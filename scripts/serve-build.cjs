#!/usr/bin/env node
// 36-export — serve the BUILT app (./build) the way a static host does, over the repo's local
// https certs. `vite preview` is not that: for SvelteKit it serves the intermediate client output
// through Kit's own middleware, so files the adapter or a postbuild step writes into build/ —
// export-manifest.json, which the in-app exporter reads — are not there. The export suites and
// a manual export proof run against this instead:
//
//   node scripts/serve-build.cjs [--port 5323] [--host 127.0.0.1] [--dir build] [--http] [--inject-cf-beacon]
//
// --host (default 127.0.0.1, or SERVE_BUILD_HOST): loopback only unless asked, like the other test servers.
//
// --inject-cf-beacon (36-int-121) does what Cloudflare Pages Web Analytics does to every HTML
// response: the beacon <script> before </body>. The export must strip it (exportCore.stripHostInjected).
//   LANE_DEV_CMD='node scripts/serve-build.cjs --port $PORT' e2e-slot --dev <dir> <port> -- …
//
// Unknown paths answer 404 (no SPA fallback): the app is one page at `/`, and a static host that
// rewrote everything to index.html would hide exactly the missing-file bugs an export check is for.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
/** @param {string} name @param {string} def */
const arg = (name, def) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const PORT = Number(arg('--port', process.env.PORT || '5323'));
const HOST = arg('--host', process.env.SERVE_BUILD_HOST || '127.0.0.1');
const DIR = path.resolve(ROOT, arg('--dir', 'build'));
const PLAIN = args.includes('--http');
// 94 SP3: `--gzip` compresses text responses the way Cloudflare Pages does, so a THROTTLED boot
// measurement (scripts/boot-frame.cjs) pays for gzip bytes, not raw ones
const GZIP = args.includes('--gzip');
const CF_BEACON = args.includes('--inject-cf-beacon')
	? "<!-- Cloudflare Pages Analytics --><script defer src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{\"token\": \"0123456789abcdef0123456789abcdef\"}'></script><!-- Cloudflare Pages Analytics -->"
	: '';

/** @type {Record<string, string>} */
const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json',
	'.wasm': 'application/wasm',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.glb': 'model/gltf-binary',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain; charset=utf-8'
};

/** 69 T3: the `/*` block of build/_headers (what Cloudflare Pages sends with every response) */
const SITE_HEADERS = (() => {
	/** @type {Record<string, string>} */
	const out = {};
	try {
		let inAll = false;
		for (const line of fs.readFileSync(path.join(DIR, '_headers'), 'utf8').split('\n')) {
			if (/^\S/.test(line)) inAll = line.trim() === '/*';
			else if (inAll && line.includes(':')) out[line.slice(0, line.indexOf(':')).trim()] = line.slice(line.indexOf(':') + 1).trim();
		}
	} catch {
		// no _headers: an older build
	}
	return out;
})();

/** @param {any} req @param {any} res */
function handle(req, res) {
	let rel;
	try {
		rel = decodeURIComponent(String(req.url || '/').split('?')[0]);
	} catch {
		res.writeHead(400);
		return res.end();
	}
	let file = path.join(DIR, rel);
	if (!file.startsWith(DIR)) {
		res.writeHead(403);
		return res.end();
	}
	if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
	// 94 SP1: `/play` is `play.html` — what Cloudflare Pages does for every prerendered page
	if (!fs.existsSync(file) && !path.extname(file) && fs.existsSync(file + '.html')) file = file + '.html';
	if (!fs.existsSync(file)) {
		res.writeHead(404, { 'Content-Type': 'text/plain' });
		return res.end('not found');
	}
	const immutable = rel.startsWith('/_app/immutable/');
	const gz = GZIP && /\.(html?|m?js|css|json|svg|txt|webmanifest|wasm)$/i.test(file) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
	res.writeHead(200, {
		...SITE_HEADERS,
		'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
		'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
		...(gz ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {})
	});
	if (req.method === 'HEAD') return res.end();
	if (CF_BEACON && /\.html?$/i.test(file)) return res.end(fs.readFileSync(file, 'utf8').replace(/<\/body>/i, CF_BEACON + '</body>'));
	if (gz) return fs.createReadStream(file).pipe(zlib.createGzip({ level: 6 })).pipe(res);
	fs.createReadStream(file).pipe(res);
}

if (!fs.existsSync(path.join(DIR, 'index.html'))) {
	console.error('serve-build: no build at ' + DIR + ' (npm run build first)');
	process.exit(1);
}
const server = PLAIN
	? http.createServer(handle)
	: https.createServer({ cert: fs.readFileSync(path.join(ROOT, 'certs/localhost.crt')), key: fs.readFileSync(path.join(ROOT, 'certs/localhost.key')) }, handle);
server.listen(PORT, HOST, () => console.log(`serve-build: ${PLAIN ? 'http' : 'https'}://localhost:${PORT}/ -> ${path.relative(ROOT, DIR)}`));
