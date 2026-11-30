// mac-safari: the parts of tests/e2e/lib/safari.cjs that need no Safari — the one-Safari-at-a-time lock, the
// functions-only rule for page code, and the HTTP/1.1 front (Safari cannot load the dev app from vite's HTTP/2 server).
import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require = createRequire(import.meta.url);
const safari = require('../e2e/lib/safari.cjs');

/** @type {string[]} */
const dirs = [];
const lockDir = () => {
	const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'safari-lock-test-')), 'lock');
	dirs.push(path.dirname(d));
	return d;
};
afterEach(() => {
	for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('the Safari lock', () => {
	it('is held by one run: a second taker waits, then gives up with the holder named', async () => {
		const dir = lockDir();
		const release = await safari.lock(1000, dir);
		expect(fs.readFileSync(path.join(dir, 'pid'), 'utf8')).toBe(String(process.pid));
		await expect(safari.lock(300, dir)).rejects.toThrow(
			/another run holds the Safari lock \(pid \d+/
		);
		release();
		expect(fs.existsSync(dir)).toBe(false);
		const again = await safari.lock(300, dir);
		again();
	});
	it('takes over a lock whose holder is gone', async () => {
		const dir = lockDir();
		fs.mkdirSync(dir);
		// a pid that cannot be alive (above every platform's pid range)
		fs.writeFileSync(path.join(dir, 'pid'), '2147483646');
		const release = await safari.lock(1000, dir);
		expect(fs.readFileSync(path.join(dir, 'pid'), 'utf8')).toBe(String(process.pid));
		release();
	});
	it('a release by a run that no longer holds it leaves the new holder alone', async () => {
		const dir = lockDir();
		const release = await safari.lock(1000, dir);
		fs.writeFileSync(path.join(dir, 'pid'), '2147483645');
		release();
		expect(fs.existsSync(dir)).toBe(true);
	});
});

describe('page code', () => {
	it('is a function, never a string', () => {
		expect(() => safari.scriptOf(/** @type {any} */ ('return 1'))).toThrow(/takes a function/);
		const add = /** @type {(a: number, b: number) => number} */ ((a, b) => a + b);
		expect(safari.scriptOf(add)).toBe('return ((a, b) => a + b).apply(null, arguments);');
	});
});

describe('the HTTP/1.1 front', () => {
	const certs = path.resolve(__dirname, '../../certs');
	const haveCerts =
		fs.existsSync(path.join(certs, 'localhost.key')) &&
		fs.existsSync(path.join(certs, 'localhost.crt'));
	it.skipIf(!haveCerts)(
		'passes a request through to an HTTP/2 upstream and answers in HTTP/1.1',
		async () => {
			const http2 = require('http2');
			const https = require('https');
			const creds = {
				key: fs.readFileSync(path.join(certs, 'localhost.key')),
				cert: fs.readFileSync(path.join(certs, 'localhost.crt'))
			};
			// vite's own shape: a secure HTTP/2 server that also speaks HTTP/1.1
			const up = http2.createSecureServer({ ...creds, allowHTTP1: true }, (req, res) => {
				res.setHeader('content-type', 'text/javascript');
				res.end(`export const path = ${JSON.stringify(req.url)}; // ${req.httpVersion}`);
			});
			await new Promise((r) => up.listen(0, '127.0.0.1', () => r(null)));
			const port = /** @type {import('net').AddressInfo} */ (up.address()).port;
			const front = await safari.http1Front(`https://localhost:${port}/`, { certs });
			try {
				const got = await new Promise((resolve, reject) => {
					https
						.get(
							front.url + 'src/lib/x.js?v=1',
							/** @type {any} */ ({ rejectUnauthorized: false, ALPNProtocols: ['h2', 'http/1.1'] }),
							(res) => {
								let body = '';
								res.on('data', (d) => (body += d));
								res.on('end', () =>
									resolve({
										version: res.httpVersion,
										status: res.statusCode,
										type: res.headers['content-type'],
										body
									})
								);
							}
						)
						.on('error', reject);
				});
				expect(got.version).toBe('1.1');
				expect(got.status).toBe(200);
				expect(got.type).toBe('text/javascript');
				expect(got.body).toContain('export const path = "/src/lib/x.js?v=1"');
			} finally {
				await front.close();
				await new Promise((r) => up.close(r));
			}
		}
	);
});
