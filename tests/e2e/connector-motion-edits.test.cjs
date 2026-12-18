// motion-vs-edits (owner connector feedback + ADD, 19 Dec) — edits made while motion plays, or after it stopped, stay,
// through a real connector tab (fake relay):
//   A. a keys clip that keys only position/rotation, PLAYING: update_objects colour and a material edit (metalness,
//      roughness) stay frame after frame (get_material reads them), through stop + play; a clip that KEYS colour still
//      drives it and the answer says so (drivenByClip names the clip)
//   B. after that clip played and stopped, update_objects position / rotationDeg / scale write the AUTHORED pose:
//      list_scene reads the new place, the answer reports the move, and a save's park keeps it
//   C. a colour edit made while the clip played marks the scene dirty and survives the save's park (it used to be parked
//      back to the colour the clip started from, the "reverted to saved grey")
//   S. save while a clip PLAYS, reload, restore: colour, metalness, scale and the post-Stop pose come back as edited
//   R. a Rotate / Motor turns ON TOP of a rotation the AI or the Inspector sets: update_objects rotationDeg tilts the
//      spinning wheel, a typed Inspector rotation too
// Counterfactual (STATUS motion-vs-edits): on origin/main 0e080c6f7 A, B and C go red; R: see STATUS.
// Run: APP_URL='https://localhost:7300/' node tests/e2e/connector-motion-edits.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const pa = A.page;
	await pa.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));

	const made = await pa.evaluate(async () => {
		const S = window.__tp.test.v1;
		const list = () => {
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			return [...g.children];
		};
		const before = new Set(list().map((o) => o.uuid));
		const make = async (name, pos) => {
			S.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 400));
			const o = list().find((x) => !before.has(x.uuid));
			before.add(o.uuid);
			o.name = name;
			o.position.set(...pos);
			o.updateMatrix();
			return o.uuid;
		};
		return { crate: await make('Crate', [0, 0.5, 0]), lamp: await make('Lamp', [3, 0.5, 2]), wheel: await make('Wheel', [-3, 1, 0]), fan: await make('Fan', [-6, 1, 0]) };
	});

	const relay = await fakeRelay(pa);
	await installProvider(pa);
	await pa.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	const tools = relay.frames.find((x) => x.f.type === 'hello')?.f?.tools ?? [];
	const HANG_MS = 600000; // a dead tab becomes a FAIL row, not the runner's kill (connector-timeline says why)
	const answered = async (id) => {
		const t0 = Date.now();
		for (;;) {
			const a = relay.frames.find((x) => x.f.id === id && (x.f.type === 'result' || x.f.type === 'error'));
			if (a) return a.f;
			if (Date.now() - t0 > HANG_MS || (await connectorPhase(A).catch(() => null)) !== 'connected') return null;
			await new Promise((r) => setTimeout(r, 150));
		}
	};
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 't' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await answered(id);
		return a ? (a.type === 'result' ? a.result : { error: a.error?.message ?? a.error }) : { error: 'no answer' };
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 400);
	const json = (r) => (typeof r === 'string' ? (() => { try { return JSON.parse(r); } catch { return r; } })() : r?.content?.[0]?.text ? json(r.content[0].text) : r);
	// the material tools by the connector's own names (a family action, or the plain name)
	const setMat = (args) => (tools.includes('set_material') ? ex('set_material', args) : ex('set_look', { action: 'material', ...args }));
	const getMat = (args) => (tools.includes('get_material') ? ex('get_material', args) : ex('get_look', { action: 'material', ...args }));
	const live = (u) => pa.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		const m = o.material;
		return { pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray(), color: '#' + m.color.getHexString(), metalness: m.metalness, roughness: m.roughness };
	}, u);
	const near = (a, b, e = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < e);

	// ---------- A. a playing move clip leaves the look alone ----------
	const keyed = json(await ex('key_object', { object: 'Crate', clip: 'Bob', loop: 'pingpong', keys: [{ t: 0, position: [0, 0.5, 0], rotation: [0, 0, 0] }, { t: 1, position: [0, 1.5, 0], rotation: [0, 90, 0] }] }));
	h.check(!keyed?.error, 'premise: key_object made the Bob clip and plays it: ' + short(keyed));
	await pa.waitForTimeout(500);
	const recol = json(await ex('update_objects', { updates: [{ uuid: made.crate, color: '#ff0000' }] }));
	h.check(recol?.updated?.[0]?.ok === true && !recol.updated[0].drivenByClip, 'A. update_objects colour while Bob plays: ok, no clip note (Bob keys no colour): ' + short(recol));
	const mat = json(await setMat({ objects: [made.crate], metalness: 0.9, roughness: 0.15 }));
	h.check(!mat?.error && !mat?.updated?.[0]?.drivenByClip, 'A. a material edit while Bob plays: ok, no clip note: ' + short(mat));
	await pa.waitForTimeout(1200);
	const a1 = await live(made.crate);
	h.check(a1.color === '#ff0000' && Math.abs(a1.metalness - 0.9) < 1e-3 && Math.abs(a1.roughness - 0.15) < 1e-3, 'A. frames later the live look is still the edit (red, metalness 0.9, roughness 0.15): ' + short(a1));
	const got = json(await getMat({ object: made.crate }));
	h.check(got?.slots?.[0]?.color === '#ff0000' && Math.abs(got.slots[0].metalness - 0.9) < 1e-3, 'A. get_material reads the edit back: ' + short(got?.slots?.[0] ?? got));
	const moving = (await live(made.crate)).pos[1];
	await pa.waitForTimeout(300);
	h.check(Math.abs((await live(made.crate)).pos[1] - moving) > 1e-4, 'A. Bob still moves the crate');

	// ---------- C. dirty + the save's park keep the colour ----------
	const dirty = await pa.evaluate(async () => {
		const AS = await window.__tp.test.v1.autosave;
		let n;
		AS.dirtyPulse.subscribe((v) => (n = v))();
		return n;
	});
	const recol2 = json(await ex('update_objects', { updates: [{ uuid: made.crate, color: '#00aaff' }] }));
	const dirty2 = await pa.evaluate(async () => {
		const AS = await window.__tp.test.v1.autosave;
		let n;
		AS.dirtyPulse.subscribe((v) => (n = v))();
		return n;
	});
	h.check(recol2?.updated?.[0]?.ok === true && dirty2 > dirty, `C. a connector colour edit marks the scene dirty (pulse ${dirty} -> ${dirty2})`);
	await pa.waitForTimeout(400);
	const parked = await pa.evaluate(async (uuid) => {
		const AP = await window.__tp.test.v1.animationPreview;
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		const unpark = AP.parkAuthoredAtBase(); // what every save does before it serializes
		const saved = '#' + o.material.color.getHexString();
		unpark();
		return { saved, after: '#' + o.material.color.getHexString() };
	}, made.crate);
	h.check(parked.saved === '#00aaff' && parked.after === '#00aaff', 'C. a save while Bob plays stores the edited colour, and it stays after: ' + short(parked));

	// stop + play: the look stays
	await ex('play_clip', { object: 'Crate', state: 'stop' });
	await pa.waitForTimeout(300);
	await ex('play_clip', { object: 'Crate', clip: 'Bob' });
	await pa.waitForTimeout(900);
	const a2 = await live(made.crate);
	h.check(a2.color === '#00aaff' && Math.abs(a2.metalness - 0.9) < 1e-3, 'A. stop + play keeps the edited look: ' + short(a2));

	// a clip that keys colour drives it, and the answer names it
	const flash = json(await ex('key_object', { object: 'Lamp', clip: 'Flash', keys: [{ t: 0, color: '#ffff00' }, { t: 1, color: '#ff00ff' }] }));
	h.check(!flash?.error, 'premise: the Lamp plays a colour clip: ' + short(flash));
	await pa.waitForTimeout(400);
	const over = json(await ex('update_objects', { updates: [{ uuid: made.lamp, color: '#00ff00' }] }));
	h.check(/driven by clip "Flash"/.test(over?.updated?.[0]?.drivenByClip ?? ''), 'A. update_objects colour on a clip that keys colour says the clip drives it: ' + short(over?.updated?.[0]));
	const over2 = json(await setMat({ objects: [made.lamp], color: '#00ff00' }));
	h.check(/driven by clip "Flash"/.test(over2?.updated?.[0]?.drivenByClip ?? ''), 'A. set_material colour says so too: ' + short(over2?.updated?.[0]));

	// ---------- B. after Stop, a transform edit is the authored pose ----------
	await ex('play_clip', { object: 'Lamp', state: 'stop' });
	const keyed2 = json(await ex('key_object', { object: 'Lamp', clip: 'Hop', keys: [{ t: 0, position: [3, 0.5, 2] }, { t: 0.5, position: [3, 1.5, 2] }] }));
	h.check(!keyed2?.error, 'premise: the Lamp hops: ' + short(keyed2));
	await pa.waitForTimeout(800);
	await ex('play_clip', { object: 'Lamp', state: 'stop' });
	await pa.waitForTimeout(300);
	const moved = json(await ex('update_objects', { updates: [{ uuid: made.lamp, position: [3, 0.5, 1.5], rotationDeg: [0, 45, 0], scale: [2, 2, 2] }] }));
	const row = moved?.updated?.[0] ?? {};
	h.check(row.ok === true, 'B. update_objects after Stop: ok: ' + short(moved));
	h.check(/position|moved|rotation|turn/i.test(JSON.stringify(moved?.changed ?? moved)), 'B. the answer reports the move / turn: ' + short(moved?.changed ?? moved));
	const listed = json(await ex('list_scene', { name: 'Lamp' }));
	const lrow = listed?.objects?.find((o) => o.uuid === made.lamp) ?? listed?.objects?.[0];
	const lp = lrow?.position;
	h.check(Array.isArray(lp) && near(lp, [3, 0.5, 1.5], 0.01), 'B. list_scene reads the new place [3, 0.5, 1.5]: ' + short(lp ?? listed));
	const parkedB = await pa.evaluate(async (uuid) => {
		const AP = await window.__tp.test.v1.animationPreview;
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		const unpark = AP.parkAuthoredAtBase();
		const saved = { pos: o.position.toArray(), rotY: (o.rotation.y * 180) / Math.PI, scale: o.scale.toArray() };
		unpark();
		return saved;
	}, made.lamp);
	h.check(near(parkedB.pos, [3, 0.5, 1.5], 0.01) && Math.abs(parkedB.rotY - 45) < 0.1 && near(parkedB.scale, [2, 2, 2], 0.01), 'B. a save parks the lamp at the edited pose: ' + short(parkedB));

	// ---------- R. Rotate / Motor on top of a set rotation ----------
	await pa.evaluate((m) => {
		const S = window.__tp.test.v1;
		S.flowNodes.set([
			{ id: 'rot', type: 'rotor', position: { x: 0, y: 0 }, data: { label: 'Rotate / Motor', axis: 'y', rpm: 20, torque: 50, spinUp: 0, on: true } },
			{ id: 'sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { label: 'Object', selected: m.wheel } },
			{ id: 'rot2', type: 'rotor', position: { x: 0, y: 200 }, data: { label: 'Rotate / Motor', axis: 'y', rpm: 20, torque: 50, spinUp: 0, on: true } },
			{ id: 'sel2', type: 'objectselector', position: { x: 300, y: 200 }, data: { label: 'Object', selected: m.fan } }
		]);
		S.flowEdges.set([{ id: 'e1', source: 'rot', target: 'sel' }, { id: 'e2', source: 'rot2', target: 'sel2' }]);
	}, made);
	await pa.waitForTimeout(800);
	/** the angle (deg) between the object's own up axis (its spin axis) and world up, and its spin angle about it */
	const tilt = (u) => pa.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		const up = o.up.clone().set(0, 1, 0).applyQuaternion(o.quaternion);
		return (Math.acos(Math.max(-1, Math.min(1, up.y))) * 180) / Math.PI;
	}, u);
	const spinOf = (u) => pa.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const q = g.getObjectByProperty('uuid', uuid).quaternion;
		return [q.x, q.y, q.z, q.w];
	}, u);
	h.check((await tilt(made.wheel)) < 1, 'premise: the wheel spins upright');
	const turned = json(await ex('update_objects', { updates: [{ uuid: made.wheel, rotationDeg: [30, 0, 0] }] }));
	h.check(turned?.updated?.[0]?.ok === true, 'premise: update_objects rotationDeg on the spinning wheel: ' + short(turned));
	await pa.waitForTimeout(700);
	const t1 = await tilt(made.wheel);
	const q1 = await spinOf(made.wheel);
	await pa.waitForTimeout(400);
	const q2 = await spinOf(made.wheel);
	h.check(Math.abs(t1 - 30) < 1, `R. the wheel keeps the 30 degree tilt the AI set while it spins (${t1.toFixed(2)} degrees)`);
	h.check(!near(q1, q2, 1e-3), 'R. ...and still spins on top of it');

	// the Inspector: type rotation X = 30 on the selected fan
	await pa.evaluate(async (uuid) => {
		localStorage.setItem('inspector:sec:Transform', 'open');
		window.__tp.test.v1.objectActions.selectObject(uuid, true);
	}, made.fan);
	const hasField = await pa.waitForSelector('#inspector-rotation .dn-input', { timeout: 15000 }).then(() => true, () => false);
	if (hasField) {
		await pa.waitForTimeout(300);
		const xRow = pa.locator('#inspector-rotation .dn-input').nth(0); // the angle field takes degrees
		await xRow.evaluate((el) => el.focus()); // a click times out here: the connector's own panel sits over the row
		await xRow.fill('30');
		await pa.waitForTimeout(900); // the gesture seals after 500 ms
		const t2 = await tilt(made.fan);
		h.check(Math.abs(t2 - 30) < 1, `R. a typed Inspector Rotation X = 30 on the spinning fan stays (${t2.toFixed(2)} degrees)`);
	} else h.check(false, 'R. the Inspector rotation row shows for the selected fan');

	// ---------- S. save while a clip plays, reopen (ADDENDUM 3: the SAVE wrote the clip's snapshot) ----------
	const playOn = await ex('play_clip', { object: 'Crate', clip: 'Bob' });
	h.check(!json(playOn)?.error, 'premise: Bob plays again for the save: ' + short(playOn));
	const grown = json(await ex('update_objects', { updates: [{ uuid: made.crate, scale: [1.5, 1.5, 1.5] }] }));
	h.check(grown?.updated?.[0]?.ok === true, 'premise: the crate grows while Bob plays (Bob keys no scale): ' + short(grown));
	await pa.waitForTimeout(600);
	h.check(await pa.evaluate((u) => { let p; window.__tp.test.v1.animationPreview.playback.subscribe((v) => (p = v))(); return !!p[u]?.playing; }, made.crate), 'premise: Bob is PLAYING when the scene saves');
	await pa.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await pa.waitForTimeout(1500);
	await h.freshReload(A);
	h.check(await h.answerRestore(A, 'restore', 60000), 'S. the scene is offered back and restored');
	const back = (u) => A.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		window.__tp.test.v1.animationPreview.resetPreview(uuid); // the AUTHORED pose, whatever a restored clip plays
		return { color: '#' + o.material.color.getHexString(), metalness: o.material.metalness, pos: o.position.toArray(), rotY: (o.rotation.y * 180) / Math.PI, scale: o.scale.toArray() };
	}, u);
	await h.eventually(() => back(made.crate), (o) => !!o, 'S. the crate is back', 30000);
	const crateBack = await back(made.crate); // h.eventually returns a check, not the value
	h.check(crateBack?.color === '#00aaff' && Math.abs(crateBack.metalness - 0.9) < 1e-3, 'S. the reopened crate wears the colour edited while its clip played (#00aaff, metalness 0.9): ' + short(crateBack));
	h.check(crateBack?.scale?.length === 3 && near(crateBack.scale, [1.5, 1.5, 1.5], 0.01), 'S. ...and the scale set while it played: ' + short(crateBack?.scale));
	const lampBack = await back(made.lamp);
	h.check(lampBack?.pos?.length === 3 && near(lampBack.pos, [3, 0.5, 1.5], 0.01) && Math.abs((lampBack?.rotY ?? 0) - 45) < 0.1 && lampBack?.scale?.length === 3 && near(lampBack.scale, [2, 2, 2], 0.01), 'S. the reopened lamp stands where it was moved after Stop: ' + short(lampBack));

	h.check(h.pageErrors(A).length === 0, `no page errors (${JSON.stringify(h.pageErrors(A)).slice(0, 200)})`);
	await h.finish(browser);
});
