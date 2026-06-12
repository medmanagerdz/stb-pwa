/**
 * STB CORS Proxy — optionnel, pour hébergement local ou VPS
 * Usage: node cors-proxy.js
 * L'app PWA fonctionne SANS ce proxy grâce aux proxies publics intégrés.
 * Ce fichier est utile si les proxies publics sont bloqués par votre portail.
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'X-MAC, X-Token, Content-Type, User-Agent, Authorization');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    // Get target URL from query param ?url=
    const reqUrl = new URL(req.url, `http://localhost:${PORT}`);
    let targetUrl = reqUrl.searchParams.get('url');

    if (!targetUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing ?url= parameter' }));
        return;
    }

    // Fix double-slash issue
    if (targetUrl.startsWith('http:/') && !targetUrl.startsWith('http://')) {
        targetUrl = targetUrl.replace('http:/', 'http://');
    }

    let target;
    try {
        target = new URL(targetUrl);
    } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid target URL' }));
        return;
    }

    console.log(`[${new Date().toISOString()}] ${req.method} → ${targetUrl}`);

    const isHttps = target.protocol === 'https:';
    const lib = isHttps ? https : http;

    const options = {
        hostname: target.hostname,
        port: target.port || (isHttps ? 443 : 80),
        path: target.pathname + target.search,
        method: req.method,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 9; STB)',
            'Content-Type': req.headers['content-type'] || 'application/json',
            'Accept': 'application/json, text/plain, */*'
        },
        timeout: 25000
    };

    // Forward STB-specific headers
    if (req.headers['x-mac'])   options.headers['X-MAC']   = req.headers['x-mac'];
    if (req.headers['x-token']) options.headers['X-Token'] = req.headers['x-token'];

    let body = [];
    req.on('data', chunk => body.push(chunk));
    req.on('end', () => {
        const bodyData = Buffer.concat(body);

        const proxyReq = lib.request(options, proxyRes => {
            let respData = [];
            proxyRes.on('data', chunk => respData.push(chunk));
            proxyRes.on('end', () => {
                const buf = Buffer.concat(respData);
                res.writeHead(proxyRes.statusCode, {
                    'Content-Type': proxyRes.headers['content-type'] || 'application/json',
                    'Access-Control-Allow-Origin': '*'
                });
                res.end(buf);
            });
        });

        proxyReq.on('error', err => {
            console.error('Proxy error:', err.message);
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        });

        proxyReq.on('timeout', () => {
            proxyReq.destroy();
            res.writeHead(504, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Timeout' }));
        });

        if (bodyData.length > 0) proxyReq.write(bodyData);
        proxyReq.end();
    });
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ STB CORS Proxy démarré sur http://localhost:${PORT}`);
    console.log(`📱 Test: http://localhost:${PORT}/?url=http://httpbin.org/get`);
    console.log(`\nℹ️  Ce proxy est OPTIONNEL. L'app PWA utilise des proxies publics par défaut.`);
    console.log(`   Utilisez-le si votre portail bloque les proxies publics.`);
    console.log(`   Pour l'activer dans l'app, éditez proxyStrategies dans portal-service.js`);
});
