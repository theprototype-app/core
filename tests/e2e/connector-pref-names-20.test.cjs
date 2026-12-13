// 2.0 (EDIT-14, names part) — THE NAMES TABLE, through a real connector tab (the fake relay), as the agent package's
// connector listing names the call. One page: a preference is this device's own, nothing is sent, and nothing here
// asserts a frame, so the page stops drawing.
//   1. show {preference} lists the 26 ask rows by the table's FINAL names, in the table's order, each with its default
//   2. a change by a final name asks once (Always), applies, and lands under the row's own storage key
//      (gamepad_deadzone -> gamepadPrefs.deadzone; quality_preset -> quality:preset, no second question)
//   3. with the answer, the list shows values: every untouched row reads the table's default on this device
//   4. the prepare rows read under their table names with the table's default (flag ai-prepare-card)
//   5. the 1.x names: a Settings label still names its row; `quality` is the group and with a value changes nothing;
//      the dead gizmo value `auto` is refused with the four styles; a miss names the new rows
//   6. Back puts both rows back
// Run: APP_URL='https://theprototype.app:6150/' node tests/e2e/connector-pref-names-20.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.join(__dirname, '../../tools/agent');

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
	// the table itself (a leaf module: it imports nothing), so the tab's answers are compared with the one source
	const { PREF_TABLE } = await import(pathToFileURL(path.join(__dirname, '../../src/lib/ai/prefsCore.js')).href);
	const ASK = PREF_TABLE.filter((p) => p.tier === 'ask');
	const PREPARE = PREF_TABLE.filter((p) => p.tier === 'prepare');
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	/** a call as the agent package's connector listing names it: a family resolves to its fine tool, a tool goes as it is */
	const call = async (name, args = {}, timeout = 60000) => {
		const r = resolveFamilyCall(catalog.connector.families, name, args);
		if (r && r.error) return { error: { message: r.error } };
		if (!catalog.connector.tools.some((t) => t.name === name)) return { error: { message: 'not in the connector listing: ' + name } };
		const id = 'n' + ++seq;
		relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit', 'g_1');
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if ((await btn.isVisible().catch(() => false)) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const pref = (name, value, extra = {}) => ({ action: 'preference', preference: { ...(name === undefined ? {} : { name }), ...(value === undefined ? {} : { value }) }, ...extra });
	const kept = (key) => page.evaluate((k) => localStorage.getItem(k), key);

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		localStorage.removeItem('flag:ai-prepare-card');
		// the e2e harness starts its pages on the separate-tools gizmo: back to the style a device that never chose has
		s.gizmoPrefs.gizmoStyle.set('B');
	});
	await page.waitForTimeout(1200);
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: connector-pref-names-20 asserts no frame'));

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the list: the table\'s final names, each with its default ===');
	const listed = catalog.connector.tools.find((t) => t.name === 'show');
	h.check(!!listed && listed.inputSchema.properties.action.enum.includes('preference') && !!listed.inputSchema.properties.preference?.properties?.value, 'the connector listing: show has the action preference and its object\'s field value (no new tool)');
	const list = await call('show', pref());
	const items = res(list).items ?? [];
	h.check(ASK.length === 26 && PREPARE.length === 9, `the table: 26 ask rows, 9 prepare rows (${ASK.length}, ${PREPARE.length})`);
	h.check(JSON.stringify(items.map((i) => i.name)) === JSON.stringify(ASK.map((p) => p.name)), `the list is the table's ask rows, by name, in order (${short(items.map((i) => i.name)).slice(0, 120)})`);
	const wrongDefault = items.filter((i) => i.default !== ASK.find((p) => p.name === i.name)?.default).map((i) => i.name);
	h.check(items.length === 26 && wrongDefault.length === 0, `every item says the table's default (${short(wrongDefault)})`);
	h.check(items.every((i) => !('value' in i)) && !res(list).needsConfirm, 'no value before the person has answered, and no question');
	for (const n of ['quality_preset', 'gamepad_swap_sticks', 'gamepad_invert_look_y', 'gamepad_deadzone', 'gamepad_look_sensitivity']) h.check(items.some((i) => i.name === n), `the 2.0 name ${n} is listed`);
	const group = await call('show', pref('quality'));
	h.check(res(group).count === 1 && res(group).items?.[0]?.name === 'quality_preset', `quality is a group now: it lists quality_preset (${short(res(group).items?.map((i) => i.name))})`);

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. a change by a final name: asked once, lands under the row\'s own storage key ===');
	const pad0 = await kept('gamepadPrefs');
	const ask = await call('show', pref('gamepad_deadzone', 0.3));
	h.check(res(ask).needsConfirm === true && typeof res(ask).confirmId === 'string', `gamepad_deadzone asks first (${short(ask)})`);
	h.check((await kept('gamepadPrefs')) === pad0, 'nothing is stored before the answer');
	h.check((await answerAsk('Always')) !== 'none', 'the person answers Always');
	const done = await call('show', pref(undefined, undefined, { confirmId: res(ask).confirmId, wait: 10 }));
	h.check(res(done).preference === 'gamepad_deadzone' && res(done).value === 0.3 && res(done).was === 0.15, `applied: gamepad_deadzone 0.15 -> 0.3 (${short(done)})`);
	const pad = JSON.parse((await kept('gamepadPrefs')) ?? '{}');
	h.check(pad.deadzone === 0.3, `stored under gamepadPrefs.deadzone (${short(pad)})`);
	const q = await call('show', pref('quality_preset', 'low'));
	h.check(!res(q).needsConfirm && res(q).preference === 'quality_preset' && res(q).value === 'low' && res(q).was === 'auto', `quality_preset auto -> low with no second question (${short(q)})`);
	h.check((await kept('quality:preset')) === 'low', `stored under quality:preset (${await kept('quality:preset')})`);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. with the answer, the list shows values: the untouched rows read the table\'s default ===');
	const shown = res(await call('show', pref())).items ?? [];
	const touched = { gamepad_deadzone: 0.3, quality_preset: 'low' };
	const off = shown.filter((i) => i.value !== (i.name in touched ? touched[i.name] : i.default)).map((i) => i.name + '=' + i.value + ' (default ' + i.default + ')');
	h.check(shown.length === 26 && shown.every((i) => 'value' in i), 'the list shows a value for every row now');
	h.check(off.length === 0, `on a device that never chose, each row's value is its table default (${short(off)})`);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. the prepare rows: the table\'s names and defaults ===');
	const notOn = await call('show', pref('autosave', false));
	h.check(/prepare is not on yet/.test(err(notOn)) && !res(notOn).needsConfirm, `flag off (as shipped): a prepare row changes nothing (${short(err(notOn)).slice(0, 110)})`);
	await page.evaluate(() => localStorage.setItem('flag:ai-prepare-card', 'on'));
	for (const p of PREPARE) {
		const r = res(await call('show', pref(p.name))).preference ?? {};
		h.check(r.name === p.name && r.tier === 'prepare' && r.value === p.default, `${p.name}: prepare tier, default ${p.default} (${short(r)})`);
	}
	await page.evaluate(() => localStorage.removeItem('flag:ai-prepare-card'));

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. the 1.x names ===');
	const byLabel = await call('show', pref('swap_sticks'));
	h.check(res(byLabel).preference?.name === 'gamepad_swap_sticks', `a Settings label ("Swap sticks") still names its row (${short(res(byLabel).preference?.name)})`);
	const asGroup = await call('show', pref('quality', 'high'));
	h.check(/is a group of preferences, not one row: nothing changed/.test(err(asGroup)) && !res(asGroup).needsConfirm && (await kept('quality:preset')) === 'low', `quality with a value changes nothing and says why (${short(err(asGroup)).slice(0, 120)})`);
	const dead = await call('show', pref('gizmo_style', 'auto'));
	h.check(/all_in_one, touch_puck, separate, box/.test(err(dead)) && !res(dead).needsConfirm && (await kept('gizmoStyle')) === null, `gizmo_style auto is refused with the four styles (${short(err(dead)).slice(0, 120)})`);
	const miss = await call('show', pref('look_sens', 2));
	h.check(/no preference "look_sens": nothing changed\. Nearest: .*gamepad_look_sensitivity/.test(err(miss)), `a miss names the new row (${short(err(miss)).slice(0, 140)})`);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. Back ===');
	const b1 = await call('show', { action: 'back' });
	const b2 = await call('show', { action: 'back' });
	h.check(res(b1).back === true && res(b2).back === true, `two Backs (${short(res(b1).did)} / ${short(res(b2).did)})`);
	const padEnd = JSON.parse((await kept('gamepadPrefs')) ?? '{}');
	const after = res(await call('show', pref())).items ?? [];
	h.check(padEnd.deadzone === 0.15 && after.every((i) => i.value === i.default), `both rows are back at their defaults (deadzone ${padEnd.deadzone})`);

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
	});
	// h.finish: a FAIL line makes the exit code non-zero
	await h.finish(browser);
});
