// Lane bridge-call-deadline: the agent package waits for the page with a time limit above the page's own 155 s.
// A REAL agent page (BrowserEngine) joins a host page; the test then makes the page's tpAgent.exec never answer.
//   1. the call answers {ok: false, timedOut: true, error: "<tool>: ..."} at the (shortened) limit, not never
//   2. the next call runs at once (nothing is blocked behind the stuck one) and answers for real
//   3. the stuck call's late answer is dropped and logged, never delivered to a later caller
// The limit is injected (execDeadlineMs 4 s); the 165 s value itself is pinned by tools/agent/test/deadline.test.mjs.
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const agentDir = path.resolve(__dirname, '../../tools/agent/src');
const BASE = h.URL.replace(/\/+$/, '');

h.run(async () => {
	const { BrowserEngine } = await import(pathToFileURL(path.join(agentDir, 'browserEngine.js')).href);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const engine = new BrowserEngine({ link: BASE + '/#' + A.id, name: 'Deadline', insecure: true, install: false, execDeadlineMs: 4000 });
	/** @type {string[]} */
	const warned = [];
	const origWarn = console.warn;
	console.warn = (...a) => warned.push(a.join(' '));
	try {
		await engine.start();
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => engine.joined(), (j) => j === true, 'the agent page joined the host', 120000);

		const ok0 = await engine.exec('list_scene', {});
		h.check(ok0 && !ok0.timedOut, 'an exec answers normally before the page is stuck');

		await engine.page.evaluate(() => {
			// tpAgent is frozen: swap the whole object (the bridge reads window.tpAgent on every call)
			window.__realApi = window.tpAgent;
			window.__release = null;
			window.tpAgent = { ...window.__realApi, exec: () => new Promise((res) => (window.__release = () => res({ ok: true, late: true }))) };
		});
		const t0 = Date.now();
		const stuck = await engine.exec('list_scene', {});
		const took = Date.now() - t0;
		h.check(stuck.ok === false && stuck.timedOut === true, 'a page that never answers gives {ok:false, timedOut:true}: ' + JSON.stringify(stuck).slice(0, 160));
		h.check(/^list_scene: /.test(String(stuck.error)), 'the error names the tool: ' + stuck.error);
		h.check(took >= 3500 && took < 15000, 'it answered at the limit (' + took + ' ms), not never');

		await engine.page.evaluate(() => {
			window.tpAgent = window.__realApi;
		});
		const next = await engine.exec('list_scene', {});
		h.check(next && !next.timedOut && next.late !== true, 'the next call runs and answers for real');

		await engine.page.evaluate(() => window.__release && window.__release());
		await new Promise((r) => setTimeout(r, 500));
		h.check(warned.some((l) => /late answer.*dropped/.test(l)), 'the late answer was dropped and logged');
		h.check(warned.some((l) => /list_scene: the page gave no answer/.test(l)), 'the time-out was logged once with the tool name');
	} finally {
		console.warn = origWarn;
		await engine.close().catch(() => {});
	}
	await h.finish(browser);
});
