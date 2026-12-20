// Roadmap 113 row 2 — `theprototype-agent watch inbox` / `theprototype-agent watch file <path>`: one JSON line per
// event on stdout, for a watcher such as Claude Code's Monitor tool. The agent stays free (no blocking call, no
// polling) and wakes the moment a message reaches its inbox or a Library file changes. Nothing is added to the MCP
// listing.
//
// The bridge (`mcp` / `serve`) runs the hub: a local socket (a unix socket in a 0700 folder, mode 0600; a named
// pipe on Windows) plus a 0600 file `~/.theprototype/watch/<pid>.json` naming it and holding a random token. A
// watcher reads that file and must send the token first, so only the same user reaches the bridge's events.
// A message line only says a message is waiting: wait_for_message still takes it (the queue is never touched).
// A file line never carries the text: files {action: "read"} has it.
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';

/** the folder of the running bridges' watch files @param {string} [home] */
export const watchDir = (home = os.homedir()) => path.join(home, '.theprototype', 'watch');

/** a request line is at most this long */
const REQUEST_MAX = 4096;

/** @param {any} c @param {any} ev */
const send = (c, ev) => {
	if (!c.destroyed) c.write(JSON.stringify({ ...ev, at: new Date().toISOString() }) + '\n');
};
/** @param {any} c @param {any} ev */
const end = (c, ev) => {
	send(c, ev);
	c.end();
};

/** @param {any} a @param {string} b */
function sameToken(a, b) {
	const x = Buffer.from(String(a ?? ''));
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The bridge's side: serve watchers until close(). `engine()` is the bridge's current engine (or null); call
 * rearm() when one becomes ready, so the watches made before it start.
 * @param {{engine: () => any, dir?: string, label?: string, log?: (m: string) => void}} o
 */
export async function startWatchHub(o) {
	const dir = o.dir ?? watchDir();
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
	const token = randomBytes(24).toString('hex');
	const win = process.platform === 'win32';
	const socket = win ? '\\\\.\\pipe\\theprototype-agent-' + process.pid + '-' + randomBytes(6).toString('hex') : path.join(dir, process.pid + '.sock');
	if (!win) fs.rmSync(socket, { force: true });
	/** @type {Map<string, {id: string, kind: string, path: string, c: any, armedOn: any, told?: boolean}>} */
	const subs = new Map();
	let n = 0;

	/** @param {{id: string, kind: string, path: string, c: any, armedOn: any, told?: boolean}} sub */
	async function arm(sub) {
		const e = o.engine();
		if (e && typeof e.watch !== 'function') return end(sub.c, { event: 'error', error: 'watch needs the browser engine' });
		if (!e || e.state !== 'ready') {
			if (!sub.told) send(sub.c, { event: 'waiting', note: 'the agent has not opened a session yet: events start when it does' });
			sub.told = true;
			return;
		}
		if (sub.armedOn === e) return;
		sub.armedOn = e;
		const r = await e.watch(sub.id, sub.kind, sub.path, (/** @type {any} */ ev) => send(sub.c, ev)).catch((/** @type {any} */ err) => ({ error: String(err?.message ?? err) }));
		if (r?.error) {
			sub.armedOn = null;
			end(sub.c, { event: 'error', error: r.error });
		}
	}

	const server = net.createServer((c) => {
		let buf = '';
		/** @type {any} */
		let sub = null;
		c.setEncoding('utf8');
		c.on('error', () => {});
		c.on('data', (/** @type {string} */ d) => {
			if (sub) return;
			buf += d;
			if (buf.length > REQUEST_MAX) return c.destroy();
			const i = buf.indexOf('\n');
			if (i < 0) return;
			/** @type {any} */
			let req;
			try {
				req = JSON.parse(buf.slice(0, i));
			} catch {
				return end(c, { event: 'error', error: 'not a watch request' });
			}
			if (!sameToken(req?.token, token)) return end(c, { event: 'error', error: 'wrong token' });
			const file = req.watch === 'file' && typeof req.path === 'string' ? req.path.trim() : '';
			if (req.watch !== 'inbox' && !file) return end(c, { event: 'error', error: 'watch inbox, or watch file <a Library path>' });
			sub = { id: 'w' + process.pid + '-' + ++n, kind: req.watch, path: file, c, armedOn: null };
			subs.set(sub.id, sub);
			send(c, { event: 'watching', what: req.watch, ...(file ? { path: file } : {}), bridge: process.pid });
			arm(sub);
		});
		c.on('close', () => {
			if (!sub) return;
			subs.delete(sub.id);
			sub.armedOn?.unwatch?.(sub.id)?.catch?.(() => {});
		});
	});
	await new Promise((res, rej) => {
		server.once('error', rej);
		server.listen(socket, () => res(null));
	});
	if (!win) fs.chmodSync(socket, 0o600);
	const info = path.join(dir, process.pid + '.json');
	fs.writeFileSync(info, JSON.stringify({ pid: process.pid, socket, token, label: o.label ?? '', started: new Date().toISOString(), cwd: process.cwd(), ppid: process.ppid }), { mode: 0o600 });
	const cleanup = () => {
		fs.rmSync(info, { force: true });
		if (!win) fs.rmSync(socket, { force: true });
	};
	process.on('exit', cleanup);
	o.log?.('watch: ' + info);
	return {
		socket,
		info,
		/** the engine changed or became ready: start the watches waiting for it */
		rearm: () => {
			for (const sub of subs.values()) arm(sub);
		},
		close: async () => {
			process.off('exit', cleanup);
			cleanup();
			for (const sub of subs.values()) end(sub.c, { event: 'closed', note: 'the bridge stopped' });
			await new Promise((res) => server.close(() => res(null)));
		}
	};
}

/** is this process alive? @param {number} pid */
function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return /** @type {any} */ (e)?.code === 'EPERM';
	}
}

/**
 * The running bridges (a stale file, its process gone, is removed).
 * @param {string} [dir] @returns {{pid: number, socket: string, token: string, label: string, started: string}[]}
 */
export function listBridges(dir = watchDir()) {
	/** @type {any[]} */
	const out = [];
	let names = [];
	try {
		names = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f));
	} catch {
		return out;
	}
	for (const f of names) {
		try {
			const b = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
			if (Number.isInteger(b?.pid) && typeof b.socket === 'string' && typeof b.token === 'string' && alive(b.pid)) out.push(b);
			else fs.rmSync(path.join(dir, f), { force: true });
		} catch {
			/* a file being written: the next run reads it */
		}
	}
	return out.sort((a, b) => String(b.started).localeCompare(String(a.started)));
}

/**
 * The CLI: `watch inbox` | `watch file <path>`, [--bridge <pid>]. Prints the bridge's lines; resolves the exit code
 * (0 never: it runs until a bad request (2), or until the bridge stops and none starts again (1)).
 * @param {string[]} words @param {{bridge?: any, once?: boolean, waitMs?: number, pollMs?: number, dir?: string, out?: NodeJS.WritableStream, err?: NodeJS.WritableStream}} [o]
 * @returns {Promise<number>}
 */
export async function runWatch(words, o = {}) {
	const out = o.out ?? process.stdout;
	const err = o.err ?? process.stderr;
	const [what, ...rest] = words;
	const file = rest.join(' ').trim();
	if (what !== 'inbox' && !(what === 'file' && file)) {
		err.write('usage: theprototype-agent watch inbox | watch file <Library path, e.g. Notes/plan.md> [--bridge <pid>]\n');
		return 2;
	}
	const all = listBridges(o.dir);
	const want = o.bridge ?? process.env.THEPROTOTYPE_AGENT_BRIDGE;
	const pick = want ? all.filter((b) => String(b.pid) === String(want)) : all;
	if (pick.length !== 1) {
		err.write(
			(!all.length
				? 'no theprototype-agent bridge is running here: start one (theprototype-agent mcp <link>, or serve) first\n'
				: want
					? 'no bridge ' + want + ' here. Running: '
					: 'more than one bridge runs here: pick one with --bridge <pid>. Running: ') +
				all.map((b) => b.pid + (b.label ? ' (' + b.label + ')' : '')).join(', ') +
				'\n'
		);
		return 2;
	}
	let b = pick[0];
	// team demo G11: the watch outlives a bridge restart. When the bridge stops, wait for the next one here (one that
	// started after the stop, same label and working folder) and subscribe again; `--once` keeps the old exit 1.
	const again = o.once ? 0 : (o.waitMs ?? RESTART_WAIT_MS);
	for (;;) {
		const rc = await watchOne(b, what, file, out, err, again > 0);
		if (rc !== -1) return rc;
		const next = await nextBridge(o.dir, b, again, o.pollMs ?? 1000);
		if (!next) {
			out.write(JSON.stringify({ event: 'closed', note: 'no bridge started again', at: new Date().toISOString() }) + '\n');
			return 1;
		}
		b = next;
		out.write(JSON.stringify({ event: 'reconnected', bridge: b.pid, note: 'the bridge started again: this watch goes on. Read your team note again if you work in a team.', at: new Date().toISOString() }) + '\n');
	}
}

/** how long a watch waits for a stopped bridge to start again */
export const RESTART_WAIT_MS = 30 * 60 * 1000;

/**
 * The bridge to go on with after `old` stopped: polls the watch folder (bridge files only, no network).
 * @param {string | undefined} dir @param {any} old @param {number} waitMs @param {number} pollMs
 */
async function nextBridge(dir, old, waitMs, pollMs) {
	const end = Date.now() + waitMs;
	const stopped = new Date(Date.now() - 2000).toISOString();
	for (;;) {
		// only a bridge that STARTED after the old one stopped, with its label and working folder: a bridge that was
		// already running is another agent's, and its inbox is not this watch's to read. Two candidates: the one the
		// same client started; still two: wait (never guess).
		const all = listBridges(dir).filter((x) => String(x.started) > stopped && x.label === old.label && /** @type {any} */ (x).cwd === old.cwd);
		const same = all.filter((x) => /** @type {any} */ (x).ppid === old.ppid);
		const hit = all.length === 1 ? all[0] : same.length === 1 ? same[0] : null;
		if (hit) return hit;
		if (Date.now() >= end) return null;
		await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(1, end - Date.now()))));
	}
}

/**
 * One subscription to one bridge. Resolves 2 (bad request), 1 (cannot reach / stopped), or -1 when the bridge
 * stopped after it had answered and `again` asks to wait for the next one.
 * @param {any} b @param {string} what @param {string} file @param {NodeJS.WritableStream} out @param {NodeJS.WritableStream} err @param {boolean} again
 * @returns {Promise<number>}
 */
function watchOne(b, what, file, out, err, again) {
	return new Promise((resolve) => {
		const c = net.connect(b.socket);
		let buf = '';
		let bad = false;
		let closed = false;
		let heard = false;
		c.setEncoding('utf8');
		c.on('connect', () => c.write(JSON.stringify({ token: b.token, watch: what, ...(what === 'file' ? { path: file } : {}) }) + '\n'));
		c.on('data', (/** @type {string} */ d) => {
			buf += d;
			let i;
			while ((i = buf.indexOf('\n')) >= 0) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 1);
				heard = true;
				if (/"event":"error"/.test(line)) bad = true;
				if (/"event":"closed"/.test(line)) closed = true;
				out.write(line + '\n');
			}
		});
		c.on('error', (e) => {
			err.write('cannot reach bridge ' + b.pid + ': ' + e.message + '\n');
			resolve(1);
		});
		c.on('close', () => {
			if (!bad && !closed) out.write(JSON.stringify({ event: 'closed', note: 'the bridge stopped', at: new Date().toISOString() }) + '\n');
			resolve(bad ? 2 : again && heard ? -1 : 1);
		});
	});
}
