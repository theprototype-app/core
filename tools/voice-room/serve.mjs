// Static server for the lab page. HTTPS when a cert is found (phones and the Quest need a secure context
// for the microphone); plain HTTP on 127.0.0.1 otherwise (localhost is a secure context on its own).
//   node serve.mjs                 -> https://<this machine>:8443/ if certs exist, else http://127.0.0.1:8443/
//   CERT=... KEY=... node serve.mjs  your own cert;  HOST / PORT to change the address
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, extname, normalize } from 'node:path';

const ROOT = join(import.meta.dirname, 'lab');
const PORT = Number(process.env.PORT || 8443);
const certDir = join(import.meta.dirname, '../../certs'); // the app's own dev certificate (certs/localhost.*), when it exists
const CERT = process.env.CERT || join(certDir, 'localhost.crt');
const KEY = process.env.KEY || join(certDir, 'localhost.key');
const tls = !process.env.HTTP && existsSync(CERT) && existsSync(KEY);
const HOST = process.env.HOST || (tls ? '0.0.0.0' : '127.0.0.1');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp3': 'audio/mpeg', '.json': 'application/json' };

function handle(req, res) {
	const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
	let file = join(ROOT, path);
	if (!file.startsWith(ROOT)) return res.writeHead(403).end();
	if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
	if (!existsSync(file)) return res.writeHead(404).end('not found');
	res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
	res.end(readFileSync(file));
}
const server = tls ? https({ cert: readFileSync(CERT), key: readFileSync(KEY) }, handle) : http(handle);
server.listen(PORT, HOST, () => {
	const proto = tls ? 'https' : 'http';
	const addrs = HOST === '0.0.0.0' ? Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address) : [HOST];
	for (const a of addrs) console.log(`lab: ${proto}://${a}:${PORT}/`);
	if (tls) console.log('(self-signed: the browser asks once; choose Advanced -> Proceed)');
});
