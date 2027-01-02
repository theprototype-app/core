// 1.92.1 (owner, 4 Dec) — ADMIT FROM REVIEW KEEPS THE INVITE'S ROLE; THE FAILED-INVITE TOAST SAYS
// WHICH LINK AND WHY. The owner's test: a second agent used the same single-use link, the host
// pressed Review and let it in, and it showed as a Viewer. The test-agents scenario "admit from
// Review keeps the invite role" is section 1 here (two agents on one link).
//
//   1 two agent pages open ONE single-use AI agent link: the first is IN, the second is a failed
//     invite join; the host's toast says, with no click, "AI agent link XXXX · already used (1 of 1)";
//     Review → Let in admits it WITH THE INVITE'S ROLE: core's invite grant names the link, its role,
//     the use (marked as let in from Review) and the dial's own proof — the facts the cloud roles
//     check re-verifies before it makes anybody an editor; the agent is told it joined by invite
//   2 COUNTERFACTUALS on stubbed dials: a used-up Person (View) link lets in with view, never edit;
//     a forged proof, a revoked link, an expired link and a link this device never made say why
//     inline and let in as a plain approval (no invite grant, no use spent)
//
// Run: APP_URL=https://theprototype.app:7248/ npm run e2e -- invite-review-role
const h = require('./helpers.cjs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const inPage = (peer, body, arg) =>
	peer.page.evaluate(
		([src, a]) => {
			let pc = null;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			return Object.getPrototypeOf(async function () {}).constructor(
				's',
				'pc',
				'arg',
				src
			)(window.__tp?.test.v1, pc, a);
		},
		[body, arg ?? null]
	);
const read = (peer, store) =>
	inPage(peer, `let v; s.${store}.subscribe((x) => (v = x))(); return v;`);
const roster = (peer) => read(peer, 'userdata');
const failed = (peer) => read(peer, 'inviteStore.failedInviteJoins');
const EMIT = `
	const fake = { peer: arg.peer, metadata: { proto: 2, features: ['fc'], ...(arg.metadata ?? {}) }, open: false, closed: false, handlers: {},
		on(ev, fn) { this.handlers[ev] = fn; }, close() { this.closed = true; }, send() {} };
	pc.peer.emit('connection', fake);
	return { closed: fake.closed };`;
const GRANT = `const g = s.inviteStore.inviteGrantFor(arg); return g ? { role: g.role, at: g.at, meta: g.meta, record: g.record } : null;`;
async function until(fn, predicate, label, timeout = 15000) {
	const start = Date.now();
	let last;
	while (Date.now() - start < timeout) {
		last = await fn();
		if (predicate(last)) {
			h.check(true, label);
			return last;
		}
		await new Promise((r) => setTimeout(r, 300));
	}
	console.log('  last: ' + JSON.stringify(last));
	h.check(false, label);
	return null;
}

h.run(async () => {
	const core = await import(
		pathToFileURL(path.join(__dirname, '../../src/lib/inviteCore.js')).href
	);
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	await H.page.waitForFunction(() => !!window.__tp?.test.v1?.inviteStore?.createInvite, null, {
		timeout: 30000
	});
	await until(
		() => inPage(H, 'return !!pc.peer.open'),
		(v) => v === true,
		'setup: H is on the signaling server',
		30000
	);
	const mint = (opts) =>
		inPage(
			H,
			'const r = s.inviteStore.createInvite({ hostId: pc.peer.id, ...arg }); return { id: r.record?.id ?? null, link: r.link, role: r.record?.role };',
			opts
		);
	const record = (id) =>
		inPage(H, 'return s.inviteStore.listInvites().find((r) => r.id === arg) ?? null', id);
	const tokOf = (link) => core.parseHashParams(new URL(link).hash).invite;
	const dial = (peer, metadata) => inPage(H, EMIT, { peer, metadata: { jr: 1, ...metadata } });
	/** the which-and-why line the toast shows for one failed dial, with no click (whichever copy is drawn) */
	const whyLine = (pid) =>
		H.page.evaluate((p) => {
			const all = [
				...document.querySelectorAll(
					'#failed-invite-joins .fij-which[data-peer="' +
						p +
						'"], #failed-invite-joins-drawer .fij-which[data-peer="' +
						p +
						'"]'
				)
			];
			return (
				(
					all.find((x) => /** @type {HTMLElement} */ (x).offsetParent !== null) ?? all[0]
				)?.textContent?.trim() ?? null
			);
		}, pid);
	/** press a control of the failed-invite row (the button's own click; the toast stack re-lays itself out) */
	const press = (sel) =>
		H.page.evaluate((q) => {
			const all = [
				...document.querySelectorAll(
					'#failed-invite-joins ' + q + ', #failed-invite-joins-drawer ' + q
				)
			];
			const b = /** @type {HTMLElement | undefined} */ (
				all.find((x) => /** @type {HTMLElement} */ (x).offsetParent !== null) ?? all[0]
			);
			b?.click();
			return !!b;
		}, sel);
	const letIn = async (pid) => {
		if (!(await H.page.locator('.fij-row[data-peer="' + pid + '"]').count()))
			await press('.fij-review');
		await H.page.waitForTimeout(200);
		// Let in waits a moment after its row shows and takes a real press
		return h.pressArmed(H.page.locator('.fij-row[data-peer="' + pid + '"] .fij-letin').filter({ visible: true }).first());
	};

	// ==================================================================== 1
	console.log('\n=== 1. two agents on one single-use link: Review admits with the invite role ===');
	const inv = await mint({ kind: 'agent' });
	h.check(!!inv.id && inv.role === 'edit', `1.0 a single-use AI agent link, Edit (${inv.role})`);
	const short = inv.id.slice(0, 4).toUpperCase();
	const hash = new URL(inv.link).hash;
	const A1 = await h.setupPage(browser, 'A1', { hash });
	await until(
		() => read(A1, 'connectionState.sessionHost'),
		(v) => v === H.id,
		'1.1 the first agent is IN by the link',
		45000
	);
	const A2 = await h.setupPage(browser, 'A2', { hash });
	await until(
		() => failed(H).then((f) => f.rows.some((r) => r.peerId === A2.id)),
		(v) => v === true,
		'1.2 the second agent on the same link is a failed invite join',
		45000
	);
	const row = (await failed(H)).rows.find((r) => r.peerId === A2.id);
	h.check(
		row?.reason === 'used' && row?.link?.id === inv.id,
		`1.3 …because the link was used up (${row?.reason}, ${row?.link?.id})`
	);
	h.check(
		read(A2, 'connectionState.sessionHost').then((v) => v !== H.id),
		'1.4 …and it is not in'
	);
	const line = await until(
		() => whyLine(A2.id),
		(t) => !!t,
		'1.5 the toast shows a line for that dial with no click'
	);
	h.check(
		line === 'AI agent link ' + short + ' · already used (1 of 1)',
		`1.6 it says WHICH link and WHY: "${line}"`
	);
	h.check(
		(await H.page.locator('.fij-row').count()) === 0,
		'1.7 …while the Review list is still closed'
	);
	h.check(await letIn(A2.id), '1.8 Review → Let in');
	await until(
		() => read(A2, 'connectionState.sessionHost'),
		(v) => v === H.id,
		'1.9 the second agent is IN',
		45000
	);
	const g = await until(
		() => inPage(H, GRANT, A2.id),
		(v) => !!v,
		"1.10 the host holds an invite grant for it (what the cloud's roles check reads)"
	);
	h.check(g?.role === 'edit', `1.11 THE INVITE'S ROLE: edit, not the plain approval (${g?.role})`);
	h.check(
		g?.meta?.i === inv.id && g?.record?.id === inv.id,
		'1.12 the grant names the link it used'
	);
	h.check(
		!!g && g.meta.p === core.inviteProof(g.record.key, A2.id, H.id),
		"1.13 …with the dial's own proof for this agent and this host"
	);
	h.check(
		!!g && g.at < g.record.expiresAt && !g.record.revoked,
		'1.14 …dialled while the link was live and not revoked'
	);
	const use = g?.record?.uses?.find((u) => u.peerId === A2.id);
	h.check(
		!!use && use.review === true,
		`1.15 the use is counted and marked as let in from Review (${JSON.stringify(use)})`
	);
	const rec = await record(inv.id);
	h.check(
		rec?.uses?.length === 2 && rec?.maxUses === 1,
		`1.16 the link shows 2 uses of 1 (${rec?.uses?.length}/${rec?.maxUses})`
	);
	h.check(
		await inPage(H, 'return s.inviteStore.joinedVia(arg)', A2.id).then((v) => v === 'invite'),
		'1.17 it joined via the invite (Users)'
	);
	h.check(
		await inPage(H, 'return pc.invitedRoles.get(arg) ?? null', A2.id).then((v) => v === 'edit'),
		"1.18 the host's dial-back carries the invite's role"
	);
	h.check(
		(await roster(H)).some((u) => u[0] === A2.id && u[6]?.kind === 'agent'),
		'1.19 its roster row says it is an agent'
	);
	h.check(!(await failed(H)).rows.some((r) => r.peerId === A2.id), '1.20 its failed row goes');

	// ==================================================================== 2
	console.log(
		'\n=== 2. counterfactuals: never more than the invite, nothing for a link that does not check out ==='
	);
	const person = await mint({ kind: 'person' });
	h.check(person.role === 'view', `2.0 a single-use Person link carries View (${person.role})`);
	const pTok = tokOf(person.link);
	await dial('p0001', { invite: core.dialInvite(pTok, 'p0001', H.id) });
	await until(
		() => roster(H).then((r) => r.some((u) => u[0] === 'p0001')),
		(v) => v === true,
		'2.1 the first person is in by the link'
	);
	await dial('p0002', { invite: core.dialInvite(pTok, 'p0002', H.id) });
	await until(
		() => whyLine('p0002'),
		(t) => t === 'Person link ' + person.id.slice(0, 4).toUpperCase() + ' · already used (1 of 1)',
		'2.2 the second says: Person link · already used (1 of 1)'
	);
	h.check(await letIn('p0002'), '2.3 Let in');
	const gv = await until(
		() => inPage(H, GRANT, 'p0002'),
		(v) => !!v,
		'2.4 a grant for it'
	);
	h.check(gv?.role === 'view', `2.5 VIEW — the invite's role, never edit (${gv?.role})`);

	// a proof made with another token but naming this link (the id is in every link; the key is not)
	const forged = {
		v: 1,
		i: inv.id,
		p: core.inviteProof(core.inviteKey(core.newToken()), 'p0003', H.id)
	};
	const revoked = await mint({ kind: 'agent', maxUses: 5 });
	const expired = await mint({ kind: 'agent', expiry: '10m', now: Date.now() - 11 * 60_000 });
	await inPage(H, 's.inviteStore.revokeInvite(arg)', revoked.id);
	const cases = [
		['p0003', forged, 'AI agent link ' + short + ' · this device cannot confirm it'],
		[
			'p0004',
			core.dialInvite(tokOf(revoked.link), 'p0004', H.id),
			'AI agent link ' + revoked.id.slice(0, 4).toUpperCase() + ' · revoked'
		],
		[
			'p0005',
			core.dialInvite(tokOf(expired.link), 'p0005', H.id),
			'AI agent link ' + expired.id.slice(0, 4).toUpperCase() + ' · expired'
		],
		['p0006', core.dialInvite(core.newToken(), 'p0006', H.id), 'A link this device did not make']
	];
	const before = await record(inv.id);
	for (const [pid, meta, want] of cases) {
		await dial(pid, { kind: 'agent', invite: meta });
		await until(
			() => whyLine(pid),
			(t) => t === want,
			`2.6 ${pid} says why: "${want}"`
		);
		h.check(await letIn(pid), `2.7 Let in ${pid}`);
		await until(
			() => roster(H).then((r) => r.some((u) => u[0] === pid)),
			(v) => v === true,
			`2.8 ${pid} is in (the host chose to)`
		);
		h.check(
			(await inPage(H, GRANT, pid)) === null,
			`2.9 …as a plain approval: no invite grant for ${pid}`
		);
		h.check(
			(await inPage(H, 'return s.inviteStore.joinedVia(arg)', pid)) === 'approval',
			`2.10 …joined via approval`
		);
		h.check(
			(await inPage(H, 'return pc.invitedRoles.get(arg) ?? null', pid)) === null,
			`2.11 …and the dial-back carries no invite role`
		);
	}
	const after = await record(inv.id);
	h.check(
		after?.uses?.length === before?.uses?.length,
		'2.12 the forged proof spent no use of the link it named'
	);
	const rv = await record(revoked.id);
	h.check(rv?.uses?.length === 0, '2.13 nor did the revoked link');

	await h.finish(browser);
});
