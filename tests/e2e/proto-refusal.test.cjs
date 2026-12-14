// 2.0 PROTO-REFUSAL: a real 1.99.1 tab and a 2.0 tab refuse each other cleanly, both ways.
//
// Protocol 2 is the one wire break (src/lib/wireProto.js): a 1.x build and a 2.0 build never exchange scene data.
// wire-proto proves the path with ONE page faking protocol 1; this suite proves it against the real last 1.x release
// (OLD_APP_URL = a built v1.99.1, served by the compat pass: desk.compat). It replaces every two-tree suite whose point
// was a 1.x peer, which cannot link to 2.0 by design.
//   1  1.99.1 joins a 2.0 host: the 1.99.1 tab is told to reload, the host never shows an approval card, lists the
//      1.99.1 tab as "needs to reload (older version)", nothing is applied either way, no link stays open
//   2  2.0 joins a 1.99.1 host: the same both ways (the 1.99.1 host is told to reload, the 2.0 joiner is told the host
//      needs to reload), no half session: no request left pending, nothing applied, no link open
//
// Run: OLD_APP_URL=<a v1.99.1 build> APP_URL=https://localhost:PORT/ node tests/e2e/proto-refusal.test.cjs
const h = require('./helpers.cjs');

const OLD_URL = process.env.OLD_APP_URL;
const STALE = 'This session uses a newer version. Reload to update.';

const inPage = (peer, body, arg) =>
	peer.page.evaluate(
		([src, a]) => {
			let pc = null;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			return Object.getPrototypeOf(async function () {}).constructor('s', 'pc', 'arg', src)(window.__tp?.test.v1, pc, a);
		},
		[body, arg ?? null]
	);
const read = (peer, store) => inPage(peer, `let v; s.${store}.subscribe((x) => (v = x))(); return v;`);
const notes = (peer) => inPage(peer, 'let v = []; s.notifications.subscribe((x) => (v = x))(); return v.map((n) => String(n.text));');
const applied = (peer, from) => inPage(peer, 'return s.wireProto.applied(arg)', from);
const open = (peer) => inPage(peer, 'return pc.openedPeers.size');

async function dialVia(peer, id) {
	await (await h.openDial(peer.page)).fill(id);
	await peer.page.getByRole('button', { name: 'Connect', exact: true }).click();
}

h.run(async () => {
	if (!OLD_URL) {
		h.fixtureMissing('OLD_APP_URL (a built v1.99.1, served by the compat pass: desk.compat)');
		return;
	}
	const browser = await h.launch();

	console.log('\n=== 1. a 1.99.1 tab joins a 2.0 host ===');
	const N = await h.setupPage(browser, 'N');
	const O = await h.setupPage(browser, 'O', { url: OLD_URL });
	h.check((await inPage(N, 'return s.wireProto.proto()')) === 2, 'premise: the tab on this build speaks protocol 2');
	h.check((await inPage(O, 'return s.wireProto.proto()')) === 1, 'premise: the v1.99.1 tab speaks protocol 1');
	await inPage(N, 's.commandsHandler.sceneCommand("/create Box 1 1 1")');
	await dialVia(O, N.id);
	await h.eventually(() => notes(O), (t) => t.some((x) => x.includes(STALE)), 'the 1.99.1 tab is told: ' + STALE, 30000);
	h.check((await O.page.locator('.tp-toast', { hasText: 'newer version' }).getByRole('button', { name: 'Reload' }).count()) >= 1, 'the notice has a Reload button');
	h.check(!(await read(O, 'waitingForApproval')).some((w) => w[0] === N.id), 'the 1.99.1 request is over (no Requesting pill)');
	h.check(!(await read(N, 'pendingApprovals')).some((c) => c.peerId === O.id), 'the 2.0 host never put up an approval card');
	await h.eventually(() => read(N, 'wireProto.olderPeers'), (r) => r.some((x) => x.peerId === O.id && x.theirs === 1), 'the 2.0 host lists the 1.99.1 tab as needing to reload', 20000);
	await O.page.waitForTimeout(3000);
	h.check((await applied(O, N.id)) === 0 && (await applied(N, O.id)) === 0, '0 messages applied either way');
	h.check((await open(O)) === 0 && (await open(N)) === 0, 'no half session: no link stays open on either side');
	await N.ctx.close();
	await O.ctx.close();

	console.log('\n=== 2. a 2.0 tab joins a 1.99.1 host ===');
	const O2 = await h.setupPage(browser, 'O2', { url: OLD_URL });
	const N2 = await h.setupPage(browser, 'N2');
	await dialVia(N2, O2.id);
	await h.eventually(() => notes(O2), (t) => t.some((x) => x.includes(STALE)), 'the 1.99.1 host is told: ' + STALE, 30000);
	await h.eventually(() => notes(N2), (t) => t.some((x) => /needs to reload \(older version\)/.test(x)), 'the 2.0 joiner is told the host needs to reload', 30000);
	h.check((await read(N2, 'wireProto.olderPeers')).some((r) => r.peerId === O2.id), 'the 2.0 joiner lists the host as needing to reload');
	h.check(!(await read(N2, 'waitingForApproval')).some((w) => w[0] === O2.id), 'the 2.0 request is over (no Requesting pill)');
	h.check(!(await read(O2, 'pendingApprovals')).some((c) => c.peerId === N2.id), 'the 1.99.1 host never put up an approval card');
	await N2.page.waitForTimeout(3000);
	h.check((await applied(O2, N2.id)) === 0 && (await applied(N2, O2.id)) === 0, '0 messages applied either way');
	h.check((await open(O2)) === 0 && (await open(N2)) === 0, 'no half session: no link stays open on either side');
	await O2.ctx.close();
	await N2.ctx.close();

	await h.finish(browser);
});
