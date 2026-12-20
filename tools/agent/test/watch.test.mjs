// Roadmap 113 row 2: `theprototype-agent watch inbox | file <path>` — the bridge's hub and the CLI client, with a
// fake engine standing in for the agent page (its watch / unwatch are what BrowserEngine forwards to tpAgent).
import { mkdtempSync, statSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { PassThrough } from 'node:stream';
import { startWatchHub, runWatch, listBridges } from '../src/watch.js';

let pass = 0;
let fail = 0;
const check = (/** @type {string} */ name, /** @type {any} */ cond) => {
	if (cond) {
		pass++;
		console.log('PASS ' + name);
	} else {
		fail++;
		console.log('FAIL ' + name);
	}
};
const tick = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

class FakeEngine {
	state = 'launching';
	/** @type {Map<string, any>} */
	subs = new Map();
	/** @type {string[]} */
	unwatched = [];
	/** @param {string} id @param {string} kind @param {string} path @param {(ev: any) => void} emit */
	async watch(id, kind, path, emit) {
		if (kind === 'file' && path === 'Nope/missing.md') return { error: 'no such file' };
		this.subs.set(id, { kind, path, emit });
		return { ok: true };
	}
	/** @param {string} id */
	async unwatch(id) {
		this.subs.delete(id);
		this.unwatched.push(id);
	}
	/** @param {string} kind @param {any} ev */
	fire(kind, ev) {
		for (const s of this.subs.values()) if (s.kind === kind) s.emit(ev);
	}
}

const dir = mkdtempSync(join(tmpdir(), 'tp-watch-'));
const wdir = join(dir, 'watch');
/** @type {any} */
let engine = null;
const hub = await startWatchHub({ engine: () => engine, dir: wdir, label: 'mcp' });

/** a CLI run collecting its stdout lines @param {string[]} words @param {any} [o] */
function cli(words, o = {}) {
	const out = new PassThrough();
	const err = new PassThrough();
	/** @type {any[]} */
	const lines = [];
	let errText = '';
	let buf = '';
	out.on('data', (d) => {
		buf += d;
		let i;
		while ((i = buf.indexOf('\n')) >= 0) {
			lines.push(JSON.parse(buf.slice(0, i)));
			buf = buf.slice(i + 1);
		}
	});
	err.on('data', (d) => (errText += d));
	const done = runWatch(words, { dir: wdir, out, err, ...o });
	return { lines, done, err: () => errText };
}

if (process.platform !== 'win32') {
	check('the watch folder is private (0700) and the bridge file 0600', (statSync(wdir).mode & 0o777) === 0o700 && (statSync(hub.info).mode & 0o777) === 0o600);
	check('the socket is 0600', (statSync(hub.socket).mode & 0o777) === 0o600);
}
const bridges = listBridges(wdir);
check('listBridges finds this bridge with its label and token', bridges.length === 1 && bridges[0].pid === process.pid && bridges[0].label === 'mcp' && bridges[0].token.length === 48);

// before the page is ready: "watching", then "waiting"; once ready, events flow
const a = cli(['inbox'], { waitMs: 1500, pollMs: 20 });
await tick(60);
check('a watcher hears "watching" then "waiting" before the agent page is up', a.lines[0]?.event === 'watching' && a.lines[0].what === 'inbox' && a.lines[0].bridge === process.pid && a.lines[1]?.event === 'waiting');
engine = new FakeEngine();
engine.state = 'ready';
hub.rearm();
await tick(40);
check('rearm arms the waiting watch on the ready page', engine.subs.size === 1);
const msg = { event: 'message', id: 'm1', chatId: 'c1', from: { kind: 'agent', id: 'agent2', label: 'Voice' }, text: 'roof is done', take: 'wait_for_message' };
engine.fire('inbox', msg);
engine.fire('inbox', { ...msg, id: 'm2', text: 'second' });
await tick(40);
const got = a.lines.filter((l) => l.event === 'message');
check('one line per message, in order, with the agent sender and an ISO time', got.length === 2 && got[0].id === 'm1' && got[1].id === 'm2' && got[0].from.kind === 'agent' && got[0].from.id === 'agent2' && /^\d{4}-\d\d-\d\dT/.test(got[0].at));
hub.rearm();
await tick(20);
check('a second rearm on the same page does not watch twice', engine.subs.size === 1);

// file watch, and a refused one
const f = cli(['file', 'Notes/voice-to-code.md'], { once: true });
await tick(60);
engine.fire('file', { event: 'file', change: 'changed', path: 'Notes/voice-to-code.md', size: 12 });
await tick(40);
check('watch file: "watching" names the path, then one line per change (no text)', f.lines[0]?.path === 'Notes/voice-to-code.md' && f.lines.some((l) => l.event === 'file' && l.change === 'changed' && l.text === undefined));
const bad = cli(['file', 'Nope/missing.md']);
const badRc = await bad.done;
check('a watch the page refuses ends with an error line and rc 2', badRc === 2 && bad.lines.some((l) => l.event === 'error' && /no such file/.test(l.error)));

// a stranger without the token
const stranger = await new Promise((res) => {
	const c = net.connect(hub.socket);
	let s = '';
	c.on('data', (d) => (s += d));
	c.on('connect', () => c.write(JSON.stringify({ token: 'x'.repeat(48), watch: 'inbox' }) + '\n'));
	c.on('close', () => res(s));
});
check('a connection without the token is refused and never watches', /wrong token/.test(String(stranger)) && engine.subs.size === 2);

// usage and a bridge picked by pid
const u = cli(['nothing']);
check('a bad request is usage, rc 2', (await u.done) === 2 && /usage/.test(u.err()));
const nb = cli(['inbox'], { bridge: '1' });
check('--bridge naming no running bridge: rc 2 and the list', (await nb.done) === 2 && new RegExp(String(process.pid)).test(nb.err()));
writeFileSync(join(wdir, '999999.json'), JSON.stringify({ pid: 999999, socket: '/nope', token: 't', label: '', started: '' }));
check('a stale bridge file (its process gone) is removed', listBridges(wdir).length === 1 && !readdirSync(wdir).includes('999999.json'));

// the bridge stops: every watcher hears "closed" and exits 1, the page watches are released
const before = engine.unwatched.length;
await hub.close();
const rcF = await f.done;
await tick(20);
check('bridge close with --once: the watcher hears "closed" once and exits 1', rcF === 1 && f.lines.at(-1).event === 'closed' && f.lines.filter((l) => l.event === 'closed').length === 1);
check('… the page watches are released', engine.unwatched.length - before === 2 && engine.subs.size === 0);
check('… and the bridge file is gone', !readdirSync(wdir).some((n) => n === process.pid + '.json'));
// team demo G11: without --once the watch waits for the bridge to start again and goes on
let aDone = null;
a.done.then((rc) => (aDone = rc));
await tick(60);
check('bridge close: a plain watch hears "closed" and stays', aDone === null && a.lines.at(-1).event === 'closed');
// another agent's bridge that was ALREADY running is never taken over (its inbox is not this watch's)
writeFileSync(join(wdir, process.ppid + '.json'), JSON.stringify({ pid: process.ppid, socket: join(wdir, 'none.sock'), token: 'y'.repeat(48), label: 'mcp', started: '2020-01-01T00:00:00.000Z', cwd: process.cwd(), ppid: process.ppid }), { mode: 0o600 });
await tick(120);
check('another bridge that ran before the stop is not taken over', aDone === null && !a.lines.some((l) => l.event === 'reconnected') && !/cannot reach/.test(a.err()));
rmSync(join(wdir, process.ppid + '.json'), { force: true });
const hub2 = await startWatchHub({ engine: () => engine, dir: wdir, label: 'mcp' });
await tick(200);
const after = a.lines.slice(a.lines.findIndex((l) => l.event === 'closed') + 1).map((l) => l.event);
check('the bridge starts again: "reconnected", then "watching" on the new bridge', after[0] === 'reconnected' && after[1] === 'watching' && engine.subs.size === 1);
engine.fire('inbox', { ...msg, id: 'm3', text: 'after the restart' });
await tick(40);
check('… and messages arrive again', a.lines.some((l) => l.event === 'message' && l.id === 'm3'));
await hub2.close();
const rcA = await a.done;
check('no bridge starts again in time: one last "closed" line and exit 1', rcA === 1 && a.lines.at(-1).event === 'closed' && /no bridge started again/.test(a.lines.at(-1).note));
const none = cli(['inbox']);
check('no bridge running: rc 2 and how to start one', (await none.done) === 2 && /no theprototype-agent bridge/.test(none.err()));

rmSync(dir, { recursive: true, force: true });
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
