// play-start-choice (owner design, 2 Dec 2026): THIS DEVICE'S "Play starts from" (start point / where I am / where I
// look), one store in three places (the Play button's right-click menu, Settings, Configure Scene badged "Only you"),
// never in the scene file. Rows: the pawn is the default; the preference overrides the pawn and Play here follows the
// last non-pawn pick; Start at: two start points on Auto keep the pick rule, a list pick starts there, a deleted pick
// falls back to Auto, a level's spawn wins; "Play from this start" is one round; a guest (a joined session) and a
// published / play-link page (embed) ignore all of it. Where I am / where I look over roofs, slabs and hills:
// play-here.test.cjs section 1c. The AI's per-run start: connector-play-107b.test.cjs + tests/unit/play107b.
const h = require('./helpers.cjs');

const store = (name) => `(() => { let v; window.__tp.test.v1.${name}.subscribe((x) => (v = x))(); return v; })()`;
const near = (a, b, eps = 0.08) => Math.abs(a - b) < eps;
const SPAWN = { position: [3, 0, -4], yaw: Math.PI / 2 };
const player = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let pc; s.playerCam.subscribe((v) => (pc = v))();
		return pc.getWorldPosition(new s.THREE.Vector3()).toArray();
	});
const aim = (page, pos, target) =>
	page.evaluate(({ pos, target }) => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const cam = get(s.editorCam), oc = get(s.orbitControls);
		oc.target.set(...target); cam.position.set(...pos); cam.lookAt(...target); oc.update(); cam.updateMatrixWorld(true);
	}, { pos, target });
const waitLocked = async (page, want) => { for (let i = 0; i < 60; i++) { if ((await page.evaluate(store('isLocked'))) === want) return true; await page.waitForTimeout(100); } return false; };
/** a 10 x 5 x 10 box at (40, _, -35) sitting on the ground, and the scene's spawn elsewhere; grounded (the default) */
const world = (page) =>
	page.evaluate(async (spawn) => {
		const s = window.__tp.test.v1;
		let g; s.objectsGroup.subscribe((x) => (g = x))();
		s.commandsHandler.sceneCommand('/create box');
		const b = g.children.at(-1); b.name = 'Roof block';
		b.scale.set(10, 5, 10); b.position.set(40, 0, -35); b.updateMatrixWorld(true);
		b.position.y -= new s.THREE.Box3().setFromObject(b).min.y; b.updateMatrixWorld(true);
		s.scenePhysics.setScenePhysics({ play: { spawn, locomotion: { fly: false } } });
		return { uuid: b.uuid, top: new s.THREE.Box3().setFromObject(b).max.y };
	}, SPAWN);
/** an ordinary Play (Ctrl+Enter), where the player stands after it, then out again */
async function ordinaryPlay(A, what) {
	const P = A.page;
	await P.mouse.move(700, 450);
	await P.keyboard.press('ControlOrMeta+Enter');
	const ok = await waitLocked(P, true);
	await P.waitForTimeout(500);
	const at = await player(P);
	h.check(ok, `${what}: an ordinary Play enters Play`);
	await h.leavePlay(A);
	await waitLocked(P, null);
	await P.waitForTimeout(300);
	return at;
}
const menuRows = async (P) => {
	await P.click('#play-button', { button: 'right' });
	await P.waitForTimeout(300);
	return P.evaluate(() => [...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')].map((el) => ({ t: el.textContent.trim(), on: el.getAttribute('aria-checked') === 'true' || !!el.querySelector('[data-checked="true"], .checked') })));
};
const pickRow = async (P, name) => { await P.getByRole('menuitem', { name, exact: true }).or(P.getByRole('menuitemcheckbox', { name, exact: true })).or(P.getByRole('menuitemradio', { name, exact: true })).first().click(); await P.waitForTimeout(200); };

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const P = A.page;
	const box = await world(P);
	await aim(P, [40, 14, -35], [40, 0, -36]); // straight over the box
	const pref = () => P.evaluate(store('playStart.playStartFrom'));

	// ---- 1. the pawn is the default whenever the scene has one ----
	h.check((await pref()) === 'start', `the default is the start point (${await pref()})`);
	let at = await ordinaryPlay(A, 'pawn default');
	h.check(near(at[0], 3) && near(at[2], -4), `pawn default: Play starts on the scene's start point (${at.map((v) => v.toFixed(2))})`);

	// ---- 2. the Play menu's rows; Where I am overrides the pawn; the same control in Settings and Configure Scene ----
	let rows = await menuRows(P);
	const names = rows.map((r) => r.t);
	h.check(['Play here', 'Start point', 'Where I am', 'Where I look'].every((n) => names.some((t) => t.startsWith(n))), `Play's menu carries Play here + the three starts (${JSON.stringify(names)})`);
	await pickRow(P, 'Where I am');
	h.check((await pref()) === 'here', `the menu row writes the device preference (${await pref()})`);
	const stored = await P.evaluate(() => localStorage.getItem('tp-play-start-from'));
	h.check(stored === 'here', `kept on this device (${stored})`);
	const inScene = await P.evaluate(() => { let g; window.__tp.test.v1.globalScene.subscribe((v) => (g = v))(); return JSON.stringify(g?.userData ?? {}); });
	h.check(!/startFrom|start-from|startAt/i.test(inScene), 'never in the scene data');
	at = await ordinaryPlay(A, 'pawn overridden');
	h.check(near(at[0], 40) && near(at[2], -35) && near(at[1], box.top + 1.7, 0.15), `pawn overridden by Where I am: on the roof under the camera, not the spawn (${at.map((v) => v.toFixed(2))}, top ${box.top.toFixed(2)})`);
	// Play here = the non-pawn pick: Where I look via Settings, then back to the start point; Play here follows it
	// Settings > Scene > Play: the real control writes the same store
	await P.evaluate(() => { const s = window.__tp.test.v1; s.settingsOpen.set(false); s.settingsSection.set('scene'); s.settingsOpen.set(true); });
	await P.waitForSelector('dialog.settings-dialog .ss-page', { timeout: 15000 }).catch(() => {});
	const sel = P.locator('dialog.settings-dialog #play-start-from-settings');
	const seen = { select: false, listbox: false, option: false };
	seen.select = await sel.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
	// the house recipe for a ThemedSelect (flow-background, flow-properties): DOM clicks on the button and the option
	await P.evaluate(() => document.querySelector('dialog.settings-dialog #play-start-from-settings')?.click());
	seen.listbox = await P.locator('.ts-list .ts-opt', { hasText: 'Where I look' }).first().waitFor({ state: 'attached', timeout: 5000 }).then(() => true, () => false);
	seen.option = await P.evaluate(() => { const o = [...document.querySelectorAll('.ts-list .ts-opt')].find((x) => x.textContent.trim() === 'Where I look'); o?.click(); return !!o; });
	await P.waitForTimeout(200);
	h.check((await pref()) === 'look', `Settings > Scene > Play sets Where I look (${await pref()} ${JSON.stringify(seen)})`);
	await P.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await P.evaluate(() => window.__tp.test.v1.playStart.setPlayStartFrom('start'));
	h.check((await P.evaluate(store('playStart.playHereFrom'))) === 'look', 'Play here keeps the last non-pawn pick (look) after going back to the start point');
	// the Configure Scene control: the same store, badged Only you
	await P.evaluate(() => window.__tp.test.v1.openSceneSection('Play'));
	await P.locator('#play-start-from-scene').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
	const sceneCtl = await P.evaluate(() => { const el = document.querySelector('#play-start-from-scene'); const row = el?.closest('div')?.parentElement?.parentElement; return el ? { text: el.textContent.trim(), badge: /Only you/.test(row?.textContent ?? '') } : null; });
	h.check(!!sceneCtl && /Start point/.test(sceneCtl.text) && sceneCtl.badge, `Configure Scene > Play shows the same control, badged Only you (${JSON.stringify(sceneCtl)})`);
	await P.evaluate(() => window.__tp.test.v1.sceneInspectorOpen?.set?.(false));
	await P.keyboard.press('Escape');

	// ---- 3. Start at: two start points; Auto keeps the pick rule; a pick starts there; deleted = Auto; a level wins ----
	const marks = await P.evaluate(() => {
		const s = window.__tp.test.v1;
		let g; s.objectsGroup.subscribe((x) => (g = x))();
		const out = [];
		for (const [name, x, z] of [['North gate', -20, -30], ['South gate', 20, 30]]) {
			s.commandsHandler.sceneCommand('/create box');
			const o = g.children.at(-1); o.name = name; o.scale.set(0.3, 0.3, 0.3); o.position.set(x, 0, z); o.updateMatrixWorld(true);
			o.userData.spawnPoint = true; o.userData.physics = { sensor: true };
			out.push(o.uuid);
		}
		return out;
	});
	at = await ordinaryPlay(A, 'Start at Auto');
	h.check(near(at[0], 3) && near(at[2], -4), `two start points, Auto: the pick rule is unchanged (the scene's spawn first) (${at.map((v) => v.toFixed(2))})`);
	rows = await menuRows(P);
	h.check(rows.some((r) => r.t.startsWith('Auto')) && rows.some((r) => r.t.startsWith('South gate')), `Play's menu lists Start at: Auto + each start point by name (${JSON.stringify(rows.map((r) => r.t))})`);
	await pickRow(P, 'South gate');
	at = await ordinaryPlay(A, 'Start at pick');
	h.check(near(at[0], 20, 0.3) && near(at[2], 30, 0.3), `a Start at pick starts there (${at.map((v) => v.toFixed(2))})`);
	// a level's spawn wins
	await P.evaluate(() => window.__tp.test.v1.playSettings.setRuntimeSpawn([-6, 0, 9], 0, 'levels'));
	h.check((await P.evaluate(() => window.__tp.test.v1.playHere.ordinaryStartNow())) === 'spawn', 'with a level started the ordinary start is the game\'s own');
	at = await ordinaryPlay(A, 'level spawn');
	h.check(near(at[0], -6, 0.3) && near(at[2], 9, 0.3), `a level's spawn wins over the Start at pick (${at.map((v) => v.toFixed(2))})`);
	await P.evaluate(() => window.__tp.test.v1.playSettings.setRuntimeSpawn(null));
	// the picked start point deleted: Auto again
	await P.evaluate((u) => { const s = window.__tp.test.v1; s.objectActions.deleteObjectsByUuid([u]); }, marks[1]);
	await P.waitForTimeout(300);
	const gone = await P.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !g.getObjectByProperty('uuid', u); }, marks[1]);
	h.check(gone, 'premise: the picked start point is deleted');
	at = await ordinaryPlay(A, 'deleted pick');
	h.check(near(at[0], 3) && near(at[2], -4), `a deleted pick falls back to Auto (${at.map((v) => v.toFixed(2))})`);

	// ---- 4. Play from this start: the start point's own menu row, one round ----
	const objRows = await P.evaluate((u) => window.__tp.test.v1.objectMenu?.buildObjectMenuItems?.(u)?.map((i) => i.label) ?? null, marks[0]);
	h.check(Array.isArray(objRows) && objRows.includes('Play from this start'), `a start point's menu offers Play from this start (${JSON.stringify(objRows)})`);
	await P.evaluate((u) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((x) => (g = x))(); s.playHere.playFromStart(g.getObjectByProperty('uuid', u)); }, marks[0]);
	h.check(await waitLocked(P, true), 'Play from this start enters Play');
	await P.waitForTimeout(500);
	at = await player(P);
	h.check(near(at[0], -20, 0.3) && near(at[2], -30, 0.3), `Play from this start: on that start point (${at.map((v) => v.toFixed(2))})`);
	await h.leavePlay(A);
	await waitLocked(P, null);
	at = await ordinaryPlay(A, 'after the round');
	h.check(near(at[0], 3) && near(at[2], -4), `...one round only: the next Play is the pawn again (${at.map((v) => v.toFixed(2))})`);

	// ---- 5. a guest (a joined session) ignores the preference ----
	await P.evaluate(() => window.__tp.test.v1.playStart.setPlayStartFrom('here'));
	await P.evaluate(() => window.__tp.test.v1.connectionState.sessionHost.set('host-peer-for-the-gate'));
	h.check((await P.evaluate(() => window.__tp.test.v1.playHere.editorStartApplies())) === false, 'a guest: the editor start does not apply');
	at = await ordinaryPlay(A, 'guest');
	h.check(near(at[0], 3) && near(at[2], -4), `a guest starts on the scene's start point whatever the preference (${at.map((v) => v.toFixed(2))})`);
	await P.evaluate(() => window.__tp.test.v1.connectionState.sessionHost.set(null));
	await A.ctx.close().catch(() => {});

	// ---- 6. a published game / play link (embed) ignores the preference ----
	const E = await h.setupPage(browser, 'E', { hash: '?embed=1', context: { viewport: { width: 1440, height: 900 } }, storage: { 'tp-play-start-from': 'here' } });
	const Q = E.page;
	const embed = await Q.evaluate(store('playMode.embedMode'));
	h.check(embed === true, `premise: an embed (published / play-link) page (${embed})`);
	h.check((await Q.evaluate(store('playStart.playStartFrom'))) === 'here', 'premise: this device prefers Where I am');
	await world(Q);
	await aim(Q, [40, 14, -35], [40, 0, -36]);
	await Q.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	h.check(await waitLocked(Q, true), 'the published page enters Play');
	await Q.waitForTimeout(500);
	at = await player(Q);
	h.check(near(at[0], 3) && near(at[2], -4), `a published link ignores the preference: the scene's start point (${at.map((v) => v.toFixed(2))})`);
	await E.ctx.close().catch(() => {});
	await h.finish(browser);
});
