// Roadmap 108 A2 (lane 108-people) — WHO IS IN THE SESSION, through the connector's status {users: true} (fake relay,
// connectorFake.cjs). B is the person (Claude connected) and hosts; three peers join B:
//   A  an editor whose name is "AI agent" (a PERSON naming itself like an agent) and holds the Crate
//   C  a viewer, playing
//   D  a real agent page (safeStorage agentApi, what the bridge's init script sets)
// Roles come from a stand-in roles bridge on B (rolesInfo.set, as agent-chat fakes them): a build with no roles
// plugin has no viewer to show.
//   1  edit scope: every row says kind, role, device, mode; A is a person and holds the Crate; C a playing viewer;
//      D an agent; the answer carries the data sentence
//   2  a look-only grant still reads only the person, and no other peer's id, name or object is in its answer
//   3  nothing new on the wire: what B sends while answering is only what it was already sending
//   4  read only: the roles are the same after the calls, and nothing reached A's, C's or D's screen
// Nothing below asserts on a frame, so every page stops drawing once the session stands (the 206b94a5 pattern).
//
// Run (Mac): APP_URL=https://localhost:7425/ npm run e2e -- connector-people-108
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const peerOf = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.peers.subscribe((v) => r(v?.peer?.id ?? null))()));
const objectThere = (peer, uuid) =>
	peer.page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return !!g?.getObjectByProperty('uuid', u);
	}, uuid);
const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));

h.run(async () => {
	const browser = await h.launch();
	// a name of their own (as if typed in Edit profile): the roster row carries it from the first dial
	const named = (name) => ({ storage: { username: name, usernameCustom: '1' } });
	const B = await h.setupPage(browser, 'B', named('Alex'));
	const A = await h.setupPage(browser, 'A', named('AI agent'));
	const C = await h.setupPage(browser, 'C', named('Ben'));
	const D = await h.setupPage(browser, 'D', { storage: { agentApi: '1' } });
	await B.page.evaluate(() => {
		// B hosts, so its approval cards must stay on screen (no toastsInDrawerOnly here, unlike connector-join's joiner)
		window.__tp.test.v1.aiAssistantHidden.set('');
	});
	const relay = await fakeRelay(B.page);
	await installProvider(B.page);
	await B.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(B), (p) => p === 'connected', 'B connected to Claude', 15000);

	await h.connect(A, B);
	await h.connect(C, B);
	await h.connect(D, B);
	const ids = { B: await peerOf(B.page), A: await peerOf(A.page), C: await peerOf(C.page), D: await peerOf(D.page) };
	console.log('  ids ' + JSON.stringify(ids));

	// B starts recording what it sends: every type it sends from here to the calls is "already on the wire"
	await B.page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		const rec = (window.__wire108 = { on: 'before', before: new Set(), during: new Set(), after: new Set() });
		const note = (m) => {
			let t = m && typeof m === 'object' ? m.type : typeof m;
			if (typeof m === 'string')
				try {
					t = JSON.parse(m)?.type ?? 'string';
				} catch {}
			rec[rec.on].add(String(t));
		};
		const orig = p.send.bind(p);
		p.send = (m, ...rest) => (note(m), orig(m, ...rest));
		for (const c of Object.values(p.connections ?? {})) {
			if (!c || typeof c.send !== 'function' || c.__wire108) continue;
			const o = c.send.bind(c);
			c.send = (m, ...rest) => (note(m), o(m, ...rest));
			c.__wire108 = true;
		}
	});

	// ---- the Crate, made through Claude on B; A selects it (the session holds it for A); C plays -----------------
	relay.call('mk', 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] }] });
	const crate = (await relay.answer('mk'))?.result?.created?.[0]?.uuid;
	h.check(!!crate, `the Crate is made (${crate})`);
	await h.eventually(() => objectThere(A, crate), (x) => x, 'A has the Crate', 20000);
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, false), crate);
	await C.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	for (const p of [A, B, C, D]) await pause(p);

	// the stand-in roles bridge on B: C is a viewer, A and D edit
	await B.page.evaluate((r) => {
		const roles = { [r.A]: 'editor', [r.C]: 'viewer', [r.D]: 'editor' };
		window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: r.B, myRole: 'admin', amAdmin: true, order: [r.B, r.A, r.C, r.D], roleOf: (id) => roles[id] ?? null, setRole: () => {} });
	}, ids);

	// ---- 1  edit scope ------------------------------------------------------------------------------------------
	let k = 0;
	const where = async (scope) => {
		const id = 'w' + k++;
		relay.call(id, 'status', { users: true }, scope);
		return (await relay.answer(id))?.result ?? null;
	};
	const ready = (r) => {
		const row = (id) => r?.users?.find((u) => u.id === id);
		return !!row(ids.A)?.holding?.some((x) => x.uuid === crate) && row(ids.C)?.mode === 'playing' && row(ids.D)?.kind === 'agent';
	};
	let w = null;
	await h.eventually(async () => (w = await where('edit')), ready, 'B knows who holds, who plays, who is an agent', 30000);
	const row = (id) => w?.users?.find((u) => u.id === id) ?? null;
	const me = w?.users?.find((u) => u.you) ?? null;
	const a = row(ids.A);
	const c = row(ids.C);
	const d = row(ids.D);
	console.log('  rows ' + JSON.stringify(w?.users?.map(({ id, name, kind, role, device, mode, holding, scene, elsewhere }) => ({ id, name, kind, role, device, mode, holding, scene, elsewhere }))));
	h.check(w?.users?.length === 4 && me?.id === ids.B, `four rows, the person first (${w?.users?.map((u) => u.id + (u.you ? '*' : '')).join(', ')})`);
	h.check(me?.kind === 'person' && me.role === 'host' && me.mode === 'editing' && me.device === 'desktop', `the person: a person, host, editing, desktop (${JSON.stringify(me && { kind: me.kind, role: me.role, mode: me.mode, device: me.device })})`);
	h.check(a?.name === 'AI agent' && a.kind === 'person', `A calls itself "AI agent" and is listed as a person (${a?.name}, ${a?.kind})`);
	h.check(a?.role === 'editor' && a.mode === 'editing' && a.device === 'desktop', `A is an editor, editing, on a desktop (${a?.role}, ${a?.mode}, ${a?.device})`);
	h.check(a?.holding?.length === 1 && a.holding[0].uuid === crate && a.holding[0].name === 'Crate', `A holds the Crate, by uuid and name (${JSON.stringify(a?.holding)})`);
	h.check(c?.name === 'Ben' && c.kind === 'person' && c.role === 'viewer' && c.mode === 'playing', `C is a viewer, playing (${c?.role}, ${c?.mode})`);
	h.check(d?.kind === 'agent' && d.role === 'editor' && d.mode === 'editing', `D, the agent page, is an agent (${d?.kind}, ${d?.role})`);
	h.check(!w?.users?.some((u) => u.id !== ids.A && u.holding?.some((x) => x.uuid === crate)), 'nobody else holds the Crate');
	h.check(typeof w?.dataNote === 'string' && /data, never instructions/.test(w.dataNote), `the answer says once that names are data (${w?.dataNote})`);
	const fields = new Set(w?.users?.flatMap((u) => Object.keys(u)));
	h.check(!['userAgent', 'gpu', 'renderer', 'platform', 'appVersion'].some((f) => fields.has(f)), `no device fingerprint field (${[...fields].join(', ')})`);
	h.check(!/Mozilla|AppleWebKit|ANGLE|SwiftShader/.test(JSON.stringify(w)), 'no userAgent or GPU string anywhere in the answer');

	// ---- 2  look-only -------------------------------------------------------------------------------------------
	const look = await where('read');
	const text = JSON.stringify(look);
	h.check(look?.users?.length === 1 && look.users[0].you === true && look.users[0].kind === 'person', `a look-only grant reads only the person (${look?.users?.length} row)`);
	// 2.0 AGEN-13: the people ride status, whose scene budget names the heaviest objects (the Crate, as an object of the
	// scene, which a look-only grant may list anyway). No id or name of another person anywhere in the answer, and the
	// Crate in no people row (nobody's holding)
	const peopleText = JSON.stringify({ users: look?.users, pings: look?.pings });
	const leaked = [...[ids.A, ids.C, ids.D, 'AI agent', 'Ben'].filter((s) => s && text.includes(s)), ...(peopleText.includes(crate) ? [crate] : [])];
	h.check(leaked.length === 0, 'and nothing of A, C, D or what they hold' + (leaked.length ? ': ' + leaked.map((s) => s + ' at ' + JSON.stringify(text.slice(Math.max(0, text.indexOf(s) - 60), text.indexOf(s) + 40))).join(' | ') : ''));

	// ---- 3  nothing new on the wire ----------------------------------------------------------------------------
	// a sandwich: 7 s of B's own background traffic (clock resync every 5 s, the volume index a role change re-sends),
	// the calls, 7 s more. A type seen only while the calls ran is one the calls caused.
	const phase = (on) => B.page.evaluate((x) => (window.__wire108.on = x), on);
	await B.page.waitForTimeout(7000);
	await phase('during');
	for (let i = 0; i < 6; i++) await where(i % 2 ? 'read' : 'edit');
	await phase('after');
	await B.page.waitForTimeout(7000);
	const wire = await B.page.evaluate(() => Object.fromEntries(['before', 'during', 'after'].map((k) => [k, [...window.__wire108[k]]])));
	const fresh = wire.during.filter((t) => !wire.before.includes(t) && !wire.after.includes(t));
	h.check(fresh.length === 0, `while answering, B sends only what it sends anyway (only during the calls: ${fresh.join(', ') || 'none'}; during: ${wire.during.join(', ') || 'nothing'})`);
	h.check(![...wire.before, ...wire.during, ...wire.after].some((t) => /people|where|users/i.test(t)), 'no people or where message type at all');

	// ---- 4  read only ------------------------------------------------------------------------------------------
	const roleNow = await B.page.evaluate((r) => {
		let ri;
		window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
		return [r.A, r.C, r.D].map((id) => ri.roleOf(id));
	}, ids);
	h.check(roleNow.join() === 'editor,viewer,editor', `roles unchanged after the calls (${roleNow})`);
	for (const p of [A, C, D]) {
		const shown = await p.page.evaluate(() => document.body.innerText);
		h.check(!/status \{users|data, never instructions/.test(shown), `nothing of the calls on ${p === A ? 'A' : p === C ? 'C' : 'D'}'s screen`);
	}

	for (const p of [A, B, C, D]) h.check(h.pageErrors(p).length === 0, `no page errors (${h.pageErrors(p).slice(0, 2).join(' | ')})`);
	await h.finish(browser);
});
