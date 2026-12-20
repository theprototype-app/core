// plan 90 A2/A8/A9: AN AGENT MARKS WHAT IT IS BUILDING; EVERYONE SEES IT, A PERSON IS ASKED, OTHER AGENTS ARE REFUSED.
// A (a person, the host), B and C (agent pages) in one session, one box X.
//   0  A selects X (a lock): B may not mark it
//   1  B marks X through update_objects {busy}: marked; A and C see B's row; A's object menu offers Cancel
//   2  A selects X: asked "Edit anyway?" first; Leave it keeps X unselected, Edit anyway selects it (asked once)
//   3  C deletes X through delete_objects: refused with the busy reason, X stays
//   4  B ends with busy {failed}: A's menu shows "failed: why" + Keep block-out; Keep removes it on A
//   5  B marks again; A presses Cancel: B's own marker ends (the cancel reached its owner)
//   6  B marks, then busy: false: the marker is gone everywhere and C may delete X
const h = require('./helpers.cjs');

const short = (x) => JSON.stringify(x).slice(0, 240);
const dbg = (page) => page.evaluate(() => window.__tp.test.v1.lockHeld.busyHooks.debug?.() ?? null);
const remoteOf = (d, peer) => (d?.remote ?? []).find((r) => r[0] === peer)?.[1] ?? [];
const menu = (page, u) => page.evaluate((x) => (window.__tp.test.v1.lockHeld.busyHooks.menu?.(x) ?? []).map((r) => ({ label: r.label, disabled: !!r.disabled })), u);
const dialog = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.confirmDialog.confirmDialog.subscribe((d) => r(d ? { title: d.title, message: d.message, yes: d.confirmLabel, no: d.cancelLabel } : null))()));
// selectedObject keeps the last object after a deselect on purpose: the selection is selectedObjects
const selected = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.selectedObjects.subscribe((l) => r(l.length === 1 ? l[0] : l.length ? 'many' : null))()));
const exec = (page, tool, args) => page.evaluate(([t, a]) => window.tpAgent.exec(t, a), [tool, args]);
const has = (page, u) => page.evaluate((x) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(!!g?.getObjectByProperty('uuid', x)))()), u);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	const C = await h.setupPage(browser, 'C', { storage: { agentApi: '1' } });
	for (const P of [B, C]) await P.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	await h.connect(C, A);
	for (const P of [B, C]) await h.eventually(() => P.page.evaluate(() => window.tpAgent.status().joined), (j) => j === true, (P === B ? 'B' : 'C') + ' (agent page) joined A', 20000);

	const X = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 300));
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		return g.children[g.children.length - 1].uuid;
	});
	for (const P of [B, C]) await h.eventually(() => has(P.page, X), (v) => v, (P === B ? 'B' : 'C') + ' has the box');
	const lockCount = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.lockedObjects.subscribe((l) => r(l.length))()));

	// ---- 0 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 0. a person holds X: the agent may not mark it ===');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => selected(A.page), (u) => u === X, '0. A selects X');
	await h.eventually(() => lockCount(B.page), (n) => n === 1, '0. B sees A\'s lock', 10000);
	const m0 = await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: { label: 'Tower' } });
	h.check(!(m0?.marked ?? []).includes(X) && (m0?.busySkipped ?? []).some((x) => x.startsWith(X)), '0. refused while a person holds it: ' + short(m0));
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await h.eventually(() => selected(A.page), (u) => u !== X, '0. A lets go');
	for (const P of [B, C]) await h.eventually(() => lockCount(P.page), (n) => n === 0, '0. no lock left on ' + (P === B ? 'B' : 'C'), 10000);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. B marks X ===');
	const m1 = await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: { label: 'Tower', progress: 0.3, status: 'walls' } });
	h.check((m1?.marked ?? []).includes(X) && (m1?.busy ?? []).includes(X), '1. update_objects busy marks X: ' + short(m1));
	await h.eventually(() => dbg(A.page), (d) => remoteOf(d, B.id).includes(X), '1. A sees B\'s marker on X', 10000);
	await h.eventually(() => dbg(C.page), (d) => (d?.remote ?? []).some((r) => r[1].includes(X)), '1. C (another agent) sees the marker on X', 10000);
	const rows1 = await menu(A.page, X);
	h.check(rows1.length === 1 && /^Cancel .+'s work on this$/.test(rows1[0].label), '1. A\'s object menu: Cancel: ' + short(rows1));
	h.check((await menu(B.page, X)).length === 0, '1. no person rows on the agent page');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. A is asked before editing ===');
	h.check((await selected(A.page)) !== X, '2. premise: X is not selected on A (' + (await selected(A.page)) + ')');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => dialog(A.page), (d) => !!d, '2. a dialog opens', 5000);
	const d1 = await dialog(A.page);
	h.check(/\(agent\)/.test(d1?.title ?? '') && /is building this: .+\. Edit anyway\?$/.test(d1?.message ?? ''), '2. the ask names the agent and the object: ' + short(d1));
	await A.page.evaluate(() => window.__tp.test.v1.confirmDialog.resolveConfirm(false));
	await A.page.waitForTimeout(300);
	const afterNo = await selected(A.page);
	h.check(afterNo !== X, '2. Leave it: X stays unselected (' + afterNo + ')');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => dialog(A.page), (d) => !!d, '2. asked again on a second try', 5000);
	await A.page.evaluate(() => window.__tp.test.v1.confirmDialog.resolveConfirm(true));
	await h.eventually(() => selected(A.page), (u) => u === X, '2. Edit anyway: X is selected', 5000);
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await A.page.waitForTimeout(300);
	h.check(!(await dialog(A.page)) && (await selected(A.page)) === X, '2. answered once: no second ask for this marker');
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await h.eventually(() => C.page.evaluate(() => new Promise((r) => window.__tp.test.v1.lockedObjects.subscribe((l) => r(l.length))())), (n) => n === 0, '2. A\'s lock is gone on C', 10000);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. another agent is refused ===');
	const del = await exec(C.page, 'delete_objects', { uuids: [X] });
	h.check(/being built by .+\(agent\)/.test(JSON.stringify(del ?? {})), '3. delete_objects refused with the busy reason: ' + short(del));
	await A.page.waitForTimeout(800);
	h.check(await has(A.page, X), '3. X still exists on A');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. failed: Keep block-out ===');
	const f = await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: { failed: 'out of parts' } });
	h.check((f?.failed ?? []).length >= 1 || Array.isArray(f?.failed) || f?.failed, '4. busy {failed} ends it: ' + short(f));
	await h.eventually(() => menu(A.page, X), (r) => r.some((x) => x.disabled && /^failed: .*out of parts/.test(x.label)) && r.some((x) => x.label === 'Keep block-out'), '4. A\'s menu: failed: why + Keep block-out', 10000);
	h.check(!(await menu(A.page, X)).some((x) => x.label === 'Retry'), '4. no Retry where no task was handed over');
	await A.page.evaluate((u) => window.__tp.test.v1.lockHeld.busyHooks.menu(u).find((r) => r.label === 'Keep block-out').action(), X);
	await h.eventually(() => menu(A.page, X), (r) => r.length === 0, '4. Keep block-out: the marker is gone on A', 5000);
	h.check(await has(A.page, X), '4. X stays');

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. A cancels B\'s work ===');
	await A.page.waitForTimeout(500);
	const m2 = await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: { label: 'Tower again' } });
	h.check((m2?.marked ?? []).includes(X), '5. B marks X again: ' + short(m2));
	await h.eventually(() => menu(A.page, X), (r) => r.length === 1 && /^Cancel /.test(r[0].label), '5. A sees it again', 10000);
	await A.page.evaluate((u) => window.__tp.test.v1.lockHeld.busyHooks.menu(u)[0].action(), X);
	await h.eventually(() => dbg(B.page), (d) => (d?.mine ?? []).some((r) => r[0] === X && !!r[5]) && !(d?.mine ?? []).some((r) => r[0] === X && !r[5]), '5. B\'s own working marker ended (as cancelled)', 10000);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. done: busy false ===');
	await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: { label: 'Last pass' } });
	await h.eventually(() => dbg(C.page), (d) => (d?.remote ?? []).some((r) => r[1].includes(X)), '6. C sees the new marker', 10000);
	const off = await exec(B.page, 'update_objects', { busy: false });
	h.check((off?.busy ?? ['x']).length === 0, '6. busy: false clears all of B\'s markers: ' + short(off));
	await h.eventually(() => dbg(C.page), (d) => !(d?.remote ?? []).some((r) => r[1].includes(X)), '6. gone on C', 10000);
	await h.eventually(() => dbg(A.page), (d) => !remoteOf(d, B.id).includes(X), '6. gone on A', 10000);
	const del2 = await exec(C.page, 'delete_objects', { uuids: [X] });
	await h.eventually(() => has(A.page, X), (v) => !v, '6. C may delete X now: ' + short(del2), 10000);

	await h.finish(browser);
});
