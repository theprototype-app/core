// lane bridge-call-deadline: the bridge waits for the page with a time limit above the page's own 155 s.
// Pure rows (injected timers) + BrowserEngine rows with a fake page. Run: node test/deadline.test.mjs
import assert from 'node:assert';
import { withDeadline, EXEC_DEADLINE_MS } from '../src/callDeadline.js';
import { BrowserEngine } from '../src/browserEngine.js';
import { execBridged } from '../src/chat.js';

let pass = 0;
let fail = 0;
async function check(name, fn) {
	try {
		await fn();
		pass++;
		console.log('PASS ' + name);
	} catch (e) {
		fail++;
		console.log('FAIL ' + name + ' :: ' + (e && e.message));
	}
}
const manual = () => {
	/** @type {Array<{fn: () => void, ms: number, live: boolean}>} */
	const timers = [];
	return {
		timers,
		setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
		clearTimer: (t) => { t.live = false; },
		fire: () => timers.filter((t) => t.live).forEach((t) => { t.live = false; t.fn(); })
	};
};

await check('limit sits above the page limit (155 s)', () => assert.ok(EXEC_DEADLINE_MS > 155000));

await check('a page that never answers gives timedOut with the tool named', async () => {
	const m = manual();
	const logs = [];
	const p = withDeadline('create_object', new Promise(() => {}), { ms: 165000, setTimer: m.setTimer, clearTimer: m.clearTimer, log: (l) => logs.push(l) });
	assert.equal(m.timers[0].ms, 165000);
	m.fire();
	const r = await p;
	assert.equal(r.ok, false);
	assert.equal(r.timedOut, true);
	assert.match(r.error, /^create_object: /);
	assert.equal(logs.length, 1);
});

await check('the page answering in time wins and the timer is cleared', async () => {
	const m = manual();
	let res;
	const p = withDeadline('t', new Promise((r) => (res = r)), { setTimer: m.setTimer, clearTimer: m.clearTimer, log: () => {} });
	res({ ok: true, v: 1 });
	assert.deepEqual(await p, { ok: true, v: 1 });
	assert.equal(m.timers[0].live, false);
});

await check('a failure in time still rejects (the caller turns it into its error)', async () => {
	const m = manual();
	const p = withDeadline('t', Promise.reject(new Error('page closed')), { setTimer: m.setTimer, clearTimer: m.clearTimer, log: () => {} });
	await assert.rejects(p, /page closed/);
});

await check('a late answer after the time-out is dropped and logged', async () => {
	const m = manual();
	const logs = [];
	let res;
	const p = withDeadline('t', new Promise((r) => (res = r)), { setTimer: m.setTimer, clearTimer: m.clearTimer, log: (l) => logs.push(l) });
	m.fire();
	const r = await p;
	res({ ok: true, late: true });
	await new Promise((r2) => setImmediate(r2));
	assert.equal(r.timedOut, true);
	assert.equal(logs.length, 2);
	assert.match(logs[1], /late answer.*dropped/);
});

await check('a late failure after the time-out is logged, never an unhandled rejection', async () => {
	const m = manual();
	const logs = [];
	let rej;
	const p = withDeadline('t', new Promise((_, r) => (rej = r)), { setTimer: m.setTimer, clearTimer: m.clearTimer, log: (l) => logs.push(l) });
	m.fire();
	await p;
	rej(new Error('boom'));
	await new Promise((r2) => setImmediate(r2));
	assert.match(logs[1], /late failure.*boom/);
});

/** an engine whose page never answers the first exec and answers the rest */
function engineWith(evaluate, ms) {
	const e = new BrowserEngine({ link: 'https://theprototype.app/#a1', execDeadlineMs: ms, launch: async () => { throw new Error('no'); } });
	e.state = 'ready';
	e.page = { evaluate };
	return e;
}

await check('engine.exec: never-settling page answers timedOut, the next call still runs (queue continues)', async () => {
	let n = 0;
	const origWarn = console.warn;
	const lines = [];
	console.warn = (l) => lines.push(String(l));
	try {
		const e = engineWith(() => (++n === 1 ? new Promise(() => {}) : Promise.resolve({ ok: true, n })), 40);
		const a = await e.exec('create_object', {});
		const b = await e.exec('create_object', {});
		assert.equal(a.timedOut, true);
		assert.match(a.error, /^create_object: /);
		assert.deepEqual(b, { ok: true, n: 2 });
		assert.ok(lines.some((l) => /create_object/.test(l)));
	} finally {
		console.warn = origWarn;
	}
});

await check('engine.exec: the page answering before the limit is passed through untouched', async () => {
	const e = engineWith(() => Promise.resolve({ ok: true, id: 'x' }), 1000);
	assert.deepEqual(await e.exec('t', {}), { ok: true, id: 'x' });
});

await check('execBridged import_asset: a stuck import call ends with the timed-out answer', async () => {
	let n = 0;
	const e = engineWith(() => (++n, new Promise(() => {})), 40);
	const origWarn = console.warn;
	console.warn = () => {};
	try {
		const big = 'A'.repeat(200);
		const r = await execBridged(e, 'import_asset', { data: big, format: 'glb' }, undefined);
		assert.equal(r.timedOut, true);
		assert.match(r.error, /^import_asset: /);
	} finally {
		console.warn = origWarn;
	}
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
