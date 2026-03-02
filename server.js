const express = require('express');
const fetch = require('node-fetch');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const API_URL = "https://db.minorhockeytalks.com/rest/v1/rpc/get_enriched_posts";
const API_KEY = "sb_publishable_B7orUTvCcFfH-2fA8cUJPQ_zneeQzGw";
const TOPIC_ID = "040edab2-a2dc-4cad-8f7a-ad6362796dd2";

const headers = {
    "apikey": API_KEY,
    "Authorization": `Bearer ${API_KEY}`,
    "Content-Type": "application/json"
};

const geoCache = new Map();

async function fetchPosts(page = 1, limit = 100) {
    const resp = await fetch(API_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            p_topic_id: TOPIC_ID,
            p_limit: limit,
            p_page: page
        })
    });
    return resp.json();
}

async function fetchAllPosts() {
    let posts = [];
    for (let page = 1; page <= 10; page++) {
        const data = await fetchPosts(page);
        if (!data || data.length === 0) break;
        posts = posts.concat(data);
        if (posts.length >= 1000) break;
    }
    return posts;
}

async function fetchGeo(ip) {
    if (geoCache.has(ip)) return geoCache.get(ip);
    
    try {
        const resp = await fetch(`http://ip-api.com/json/${ip}?fields=status,country,regionName,city,isp`);
        const data = await resp.json();
        if (data.status === 'success') {
            const geo = `${data.city}, ${data.regionName}, ${data.country} (${data.isp})`;
            geoCache.set(ip, geo);
            return geo;
        }
    } catch (e) {
        console.log('Geo lookup failed for', ip);
    }
    geoCache.set(ip, 'Unknown');
    return 'Unknown';
}

function mentionsTRTB(post) {
    const content = (post.content || '').toUpperCase();
    return content.includes('TRTB');
}

function getParentPost(posts, parentId) {
    return posts.find(p => p.id === parentId);
}

function isReplyToTRTB(posts, post) {
    const parentId = post.parent_post_id;
    if (!parentId) return false;
    const parent = getParentPost(posts, parentId);
    return parent && mentionsTRTB(parent);
}

function filterPosts(posts) {
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setDate(threeMonthsAgo.getDate() - 90);
    
    return posts.filter(post => {
        const postDate = new Date(post.created_at);
        if (postDate < threeMonthsAgo) return false;
        return mentionsTRTB(post) || isReplyToTRTB(posts, post);
    });
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/posts', async (req, res) => {
    try {
        console.log('Fetching posts...');
        const allPosts = await fetchAllPosts();
        const filtered = filterPosts(allPosts);
        
        const uniqueIPs = [...new Set(filtered.map(p => p.ip_address).filter(Boolean))];
        
        console.log(`Fetching geo for ${uniqueIPs.length} IPs...`);
        for (const ip of uniqueIPs) {
            await fetchGeo(ip);
        }
        
        const enrichedPosts = filtered.map(post => {
            let parentPost = null;
            if (post.parent_post_id) {
                const parent = getParentPost(allPosts, post.parent_post_id);
                if (parent) {
                    parentPost = {
                        content: parent.content,
                        created_at: parent.created_at,
                        ip_address: parent.ip_address,
                        geo: geoCache.get(parent.ip_address) || 'Unknown'
                    };
                }
            }
            return {
                ...post,
                geo: geoCache.get(post.ip_address) || 'Unknown',
                isReply: post.parent_post_id && !mentionsTRTB(post),
                parentPost
            };
        });
        
        const sorted = enrichedPosts.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        
        res.json({
            posts: sorted,
            stats: {
                total: sorted.length,
                uniqueIPs: uniqueIPs.length
            }
        });
    } catch (e) {
        console.error('Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.listen(PORT, () => {
    console.log(`TRTB Tracker running at http://localhost:${PORT}`);
});
