// mcp-fix (owner's connector test report, app 1.52.0) — through a real tab, against the fake relay.
//   5. a fixed joint holds: static box + spin node, ball made dynamic AFTER the joint, no anchor; a flow-moved body.
//   6. control_simulation: pause / resume while stopped is an error.
//   1. what_can_you_do answers in a real connector tab. 2. the import tools are neither advertised nor reachable.
//   3 + 4. join_session to a session that is not there fails, says so, and status never contradicts itself.
//   9. a script's pose restarts from the base: the warning, the documented form. 10. a Spin stays inside a turn; list_scene
//   and update_objects work on the authored pose.
//   7. a particle node in world space on a turned object: world axes, and pixels that go up. 8. script reach + warnings.
//   s. scene {action: "save"} saves the open scene (2.0 AGEN-14: was the tool save_scene).
// Run: APP_URL='https://theprototype.app:5491/' npm run e2e -- connector-fixes
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

/** world position of one object @returns {Promise<number[]|null>} */
const worldOf = (peer, id) =>
	peer.page.evaluate((id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', id);
		if (!o) return null;
		o.updateWorldMatrix(true, false);
		return [o.matrixWorld.elements[12], o.matrixWorld.elements[13], o.matrixWorld.elements[14]];
	}, id);
const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const sim = (action) => call('control_simulation', { action });
	// 102b (#866, roadmap 110 tier): an AI removes at most 10 objects on its own word between two presses of the person,
	// counted over its calls; this suite's clean-ups pass that, so a delete that asks gets the person's Delete
	const del = async (uuids) => {
		const r = await call('delete_objects', { uuids });
		if (!r?.result?.needsConfirm) return r;
		await A.page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('Delete'));
		return call('delete_objects', { uuids, confirmId: r.result.confirmId, wait: 10 });
	};
	const mk = async (name, primitive, position) => (await call('create_objects', { objects: [{ kind: 'primitive', primitive, name, position }] }))?.result?.created?.[0]?.uuid;
	const wait = (ms) => A.page.waitForTimeout(ms);

	// ---- 1 + 2 ------------------------------------------------------------------------------------------------
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('what_can_you_do') && hello.tools.includes('scene') && !hello.tools.includes('save_scene'), `the tab advertises what_can_you_do and scene, and no save_scene (${hello?.tools?.length} tools)`);
	h.check(hello?.tools?.includes('import_asset') && !hello?.tools?.includes('playtest'), 'the tab answers the one import (2.0 AGEN-17) and no agent-page tool');
	const help = await call('what_can_you_do', {}, 'read');
	h.check(help?.type === 'result' && /build/.test(help.result?.say ?? ''), `what_can_you_do answers in a real tab (${JSON.stringify(help).slice(0, 220)})`);
	h.check(help?.result?.can?.includes('save this scene to your library') && !/save/.test(help?.result?.cannot ?? ''), 'it knows about saving');
	h.check(!help?.result?.can?.some((c) => /in-tab|install/.test(c)), 'and nothing about agent-page tools');
	// 107 T0: the connector lists a short form of every tool; the full text of one is what_can_you_do {tool, action}
	const helpMat = await call('what_can_you_do', { tool: 'set_look', action: 'material' }, 'read');
	h.check(helpMat?.result?.tool === 'set_look' && helpMat.result.action === 'material' && /Make objects look finished/.test(helpMat.result.help ?? '') && /One undo step/.test(helpMat.result.help ?? ''), `what_can_you_do {tool, action} answers the action's full description (${String(helpMat?.result?.help).slice(0, 80)})`);
	h.check(Array.isArray(helpMat?.result?.fields?.properties?.objects?.items ? [1] : null) && typeof helpMat.result.fields.properties.maps?.description === 'string' && helpMat.result.fields.properties.maps.description.length > 60, 'with its full fields (types and the long descriptions the listing cuts)');
	const helpFam = await call('what_can_you_do', { tool: 'edit_shape' }, 'read');
	h.check(Object.keys(helpFam?.result?.actions ?? {}).join() === 'params,mesh,update,duplicate,pivot,simplify,align,boolean,convert,check,bones,deform,drape,form,unwrap,uv,uv_islands,uv_transform', `a family with no action lists its actions (${Object.keys(helpFam?.result?.actions ?? {}).join()})`);
	const helpStatus = await call('what_can_you_do', { tool: 'status' }, 'read');
	h.check(/callsBySource/.test(helpStatus?.result?.help ?? ''), 'a tool the dispatcher answers itself (status) has its long text too');
	const helpFine = await call('what_can_you_do', { tool: 'create_behaviour' }, 'read');
	h.check(/EXAMPLE \(passes the lint/.test(helpFine?.result?.help ?? '') && /kit\.pickups\.register/.test(helpFine.result.help), 'create_behaviour: the whole API and the worked example are one call away');
	const helpNone = await call('what_can_you_do', { tool: 'install_modules' }, 'read');
	// an unknown name is an ERROR answer (the tab's {error} travels as a failed call), listing what can be asked
	const noneText = String(helpNone?.error?.message ?? '');
	h.check(/No tool "install_modules" here/.test(noneText) && /set_look/.test(noneText) && !/\binstall_modules,|\bplaytest\b|\bset_material\b/.test(noneText.split('one of:')[1] ?? 'install_modules,'), `a tool the connector never runs has no help, and is not offered (${noneText.slice(0, 90)})`);
	const badArgs = await call('set_material', { objects: 'not-a-list' });
	h.check(badArgs?.error?.code === 'invalid_args' && badArgs.error.message.includes('what_can_you_do {"tool": "set_material"}'), `an argument refusal names the help call (${badArgs?.error?.message?.slice(0, 160)})`);
	// 2.0 arg-coerce (TEST-21): a list written as the JSON text that spells it is read as the list; other text is refused as before
	const asText = await call('create_objects', { objects: JSON.stringify([{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'JsonText20', position: '[6, 0.5, 6]' }]) });
	h.check(asText?.type === 'result' && !!asText.result?.created?.[0]?.uuid, `create_objects with objects as JSON text makes the box (${JSON.stringify(asText).slice(0, 200)})`);
	h.check(['objects: JSON text -> array', 'objects[0].position: JSON text -> array'].every((c) => (asText?.result?.coerced ?? []).includes(c)), `and the answer names both readings (${JSON.stringify(asText?.result?.coerced)})`);
	const textRow = (await call('list_scene', { name: 'JsonText20' }, 'read'))?.result?.objects?.[0];
	h.check(textRow?.position?.join() === '6,0.5,6', `the box stands where the text said (${JSON.stringify(textRow?.position)})`);
	const cutText = await call('create_objects', { objects: '[{"kind":"primitive","primitive":"Box","name":"CutText20"' });
	h.check(cutText?.error?.code === 'invalid_args' && /args\.objects: expected array, got string/.test(cutText.error.message), `text that is not JSON is refused in the same words (${cutText?.error?.message?.slice(0, 120)})`);
	const otherKind = await call('create_objects', { objects: '{"kind":"primitive","primitive":"Box","name":"CutText20"}' });
	h.check(otherKind?.error?.code === 'invalid_args' && /args\.objects: expected array, got string/.test(otherKind.error.message), `an object's text where a list belongs is refused too (${otherKind?.error?.message?.slice(0, 120)})`);
	h.check(!(await call('list_scene', { name: 'CutText20' }, 'read'))?.result?.objects?.length, 'and neither made anything');
	const stillSay = await call('what_can_you_do', { tool: '  ' }, 'read');
	h.check(/build/.test(stillSay?.result?.say ?? ''), 'an empty tool name is the spoken summary, as before');
	// 2.0 AGEN-17: the one import is offered here for MODEL files only; any other file is refused with where to send it
	const imp = await call('import_asset', { data: Buffer.from('{"walk": [1, 2, 3]}').toString('base64'), name: 'not-a-model' });
	h.check(/model file here/.test(JSON.stringify(imp)) && /action: \\?"image\\?"/.test(JSON.stringify(imp)), `import of a file that is not a model is refused through the connector (${JSON.stringify(imp).slice(0, 200)})`);
	const impPath = await call('import_asset', { path: '/etc/hostname' });
	h.check(/read by the agent bridge/.test(JSON.stringify(impPath)), `a local path means nothing in a person's tab (${JSON.stringify(impPath).slice(0, 160)})`);
	const playtest = await call('playtest', { steps: [] });
	h.check(playtest?.type === 'error' && playtest.error?.code === 'unknown_tool', `an agent-page tool is refused (${JSON.stringify(playtest).slice(0, 160)})`);
	const mesh = await call('generate_mesh', { prompt: 'a chair' });
	h.check(mesh?.type === 'error' && mesh.error?.code === 'refused' && /no mesh-generation provider/.test(mesh.error?.message ?? ''), `generate_mesh with no provider says why (${JSON.stringify(mesh).slice(0, 220)})`);

	// ---- 4: alone in its own session --------------------------------------------------------------------------
	const st0 = (await call('status', {}, 'read'))?.result;
	h.check(st0?.joined === true && st0?.waiting === false && st0?.host === null, `alone: joined, not waiting, no host (${JSON.stringify({ j: st0?.joined, w: st0?.waiting, h: st0?.host })})`);
	const meshGap = (st0?.missingTools ?? []).find((m) => m.name === 'generate_mesh');
	h.check(!!meshGap && !/not joined/.test(meshGap.reason), `generate_mesh's gap does not contradict joined (${meshGap?.reason})`);

	// ---- 3: a session that is not there -----------------------------------------------------------------------
	const origin = new URL(A.page.url()).origin;
	const answerJoin = (async () => {
		relay.call('jz', 'join_session', { link: origin + '/#ZZZ99' });
		return relay.answer('jz', 60000);
	})();
	const card = A.page.locator('#confirm-connector-join');
	await card.waitFor({ state: 'visible', timeout: 10000 });
	await wait(1500);
	h.check(!relay.frames.some((x) => x.f.id === 'jz' && x.f.type !== 'call'), 'nothing answers before the person presses Join');
	h.check((await A.page.evaluate(() => { let w; window.__tp.test.v1.waitingForApproval.subscribe((v) => (w = v))(); return w.length; })) === 0, 'and nothing was dialled');
	await A.page.locator('#confirm-dialog-join').click();
	const midway = [];
	for (let i = 0; i < 6; i++) {
		const s = (await call('status', {}, 'read'))?.result;
		midway.push({ j: s?.joined, w: s?.waiting });
		await wait(150);
	}
	h.check(midway.every((m) => !(m.j && m.w)), `joined and waiting are never both true during the dial (${JSON.stringify(midway)})`);
	const jz = await answerJoin;
	h.check(jz?.type === 'error' && /No session ZZZ99 is online/.test(jz.error?.message ?? ''), `a session that is not there is an error (${JSON.stringify(jz).slice(0, 200)})`);
	const st1 = (await call('status', {}, 'read'))?.result;
	h.check(st1?.lastJoinResult?.state === 'failed' && st1.lastJoinResult.session === 'ZZZ99', `status.lastJoinResult says so (${JSON.stringify(st1?.lastJoinResult)})`);
	h.check(st1?.joined === true && st1?.waiting === false, `the tab is back in its own session, not waiting (${st1?.joined}, ${st1?.waiting})`);

	// ---- s: scene save ----------------------------------------------------------------------------------------
	const toSave = await mk('SaveMe', 'Box', [0, 1, 6]);
	h.check(!!toSave, 'something to save');
	await A.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'x', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole() {}, synced: () => true }));
	const asViewer = await call('scene', { action: 'save', name: 'connector-fixes-viewer' });
	await A.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
	h.check(asViewer?.type === 'error' && asViewer.error?.code === 'refused' && /View-only/i.test(asViewer.error.message ?? ''), `a viewer's save is refused with the reason (${JSON.stringify(asViewer).slice(0, 160)})`);
	const saved = await call('scene', { action: 'save', name: 'connector-fixes-save' });
	h.check(saved?.type === 'result' && saved.result?.saved === true && saved.result?.name === 'connector-fixes-save', `scene save saves (${JSON.stringify(saved).slice(0, 200)})`);
	const again = await call('scene', { action: 'save' });
	h.check(again?.type === 'error' && /wait a few seconds/.test(again.error?.message ?? ''), `saves are paced (${JSON.stringify(again).slice(0, 160)})`);
	const lookOnly = await call('scene', { action: 'save' }, 'read');
	h.check(lookOnly?.type === 'error' && lookOnly.error?.code === 'refused', 'a look-only grant cannot save');
	// an AI's save may not write over another scene: its newest version would become this one, for everyone
	await wait(5500);
	const second = await call('scene', { action: 'save', name: 'connector-fixes-other' });
	h.check(second?.result?.saved === true, 'a new name saves');
	await wait(5500);
	const over = await call('scene', { action: 'save', name: 'Connector-Fixes-Save' });
	h.check(over?.type === 'error' && /different scene is already called/.test(over.error?.message ?? ''), `a save cannot take another scene's name (${JSON.stringify(over).slice(0, 160)})`);
	// nothing was saved, so the pause is short and says why, never "a save just ran"
	const soon = await call('scene', { action: 'save', name: 'connector-fixes-third' });
	h.check(soon?.type === 'error' && /^the last save failed: a different scene is already called .*Try again in 1 second$/.test(soon.error?.message ?? ''), `asked again at once: the reason and the wait (${JSON.stringify(soon).slice(0, 220)})`);
	await wait(1200);
	const third = await call('scene', { action: 'save', name: 'connector-fixes-third' });
	h.check(third?.result?.saved === true, `and a second later it saves (${JSON.stringify(third).slice(0, 160)})`);
	await del([toSave]);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	const scenario = async (label, { anchor, spin, dynamicFirst }) => {
		const box = await mk(label + '_Box', 'Box', [0, 3, 0]);
		const ball = await mk(label + '_Ball', 'Sphere', [2.5, 3, 0]);
		await call('set_physics', { updates: [{ uuid: box, mode: 'static' }] });
		if (dynamicFirst) await call('set_physics', { updates: [{ uuid: ball, mode: 'dynamic', mass: 1 }] });
		if (spin) {
			const f = await call('create_flow_nodes', { graph: box, text: 'n1 = spin {speed: 1}' });
			h.check(f?.type === 'result' && !f.result?.error, `${label}: spin node (${JSON.stringify(f).slice(0, 120)})`);
		}
		const j = await call('create_joints', { joints: [{ kind: 'fixed', a: box, b: ball, ...(anchor ? { anchor } : {}) }] });
		h.check(j?.type === 'result' && !j.result?.error, `${label}: joint made (${JSON.stringify(j).slice(0, 140)})`);
		if (!dynamicFirst) await call('set_physics', { updates: [{ uuid: ball, mode: 'dynamic', mass: 1 }] });
		await wait(1500);
		const before = await worldOf(A, ball);
		const boxAt = await worldOf(A, box);
		const go = await sim('start');
		h.check(go?.result?.simulating === true, `${label}: sim started`);
		await wait(4000);
		const after = await worldOf(A, ball);
		const liveIds = await A.page.evaluate(() => window.__tp.test.v1.physics.liveJointIds?.() ?? null);
		await sim('stop');
		await wait(500);
		const dist0 = gap(before, boxAt);
		const dist1 = gap(after, boxAt);
		console.log('MEASURE ' + JSON.stringify({ label, before, after, boxAt, dist0, dist1, liveIds }));
		h.check(Math.abs(dist1 - dist0) < 0.3 && after[1] > 1.5, `${label}: the ball held its distance from the box (${dist0.toFixed(2)} → ${dist1.toFixed(2)}, y ${after[1].toFixed(2)})`);
		await del([box, ball]);
		await wait(300);
	};
	await scenario('static, then dynamic, no anchor', {});
	await scenario('spin, then dynamic, no anchor', { spin: true });
	await scenario('spin, dynamic first, no anchor', { spin: true, dynamicFirst: true });
	await scenario('spin, then dynamic, anchor', { spin: true, anchor: [1, 3, 0] });

	// a joint with no possible body errors at once
	const lamp = (await call('create_objects', { objects: [{ kind: 'light', light: 'point', name: 'Lamp', position: [0, 4, 0] }] }))?.result?.created?.[0]?.uuid;
	const solo = await mk('Solo', 'Box', [4, 3, 0]);
	const noBody = await call('create_joints', { joints: [{ kind: 'fixed', a: lamp, b: solo }] });
	h.check(noBody?.type === 'error' && /cannot hold/.test(noBody.error?.message ?? ''), `a joint to a light is an error (${JSON.stringify(noBody).slice(0, 180)})`);

	// a mode change during a run says when it applies
	await call('set_physics', { updates: [{ uuid: solo, mode: 'dynamic', mass: 1 }] });
	await sim('start');
	const midRun = await call('set_physics', { updates: [{ uuid: solo, mode: 'static' }] });
	h.check(/next start/.test(midRun?.result?.updated?.[0]?.note ?? ''), `set_physics during a run says when it applies (${JSON.stringify(midRun).slice(0, 180)})`);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	const paused = await sim('pause');
	h.check(paused?.result?.simulating === true && paused.result.paused === true, `pause while running (${JSON.stringify(paused).slice(0, 120)})`);
	const resumed = await sim('resume');
	h.check(resumed?.result?.paused === false, 'resume while paused');
	await sim('stop');
	await h.eventually(() => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.physics.simulating.subscribe((v) => r(v))())), (x) => x === false, 'stopped', 10000);
	for (const action of ['pause', 'resume']) {
		const r = await sim(action);
		h.check(r?.type === 'error' && /not running/.test(r.error?.message ?? ''), `${action} while stopped is an error (${JSON.stringify(r).slice(0, 180)})`);
	}

	// ---- 7 ----------------------------------------------------------------------------------------------------
	// Where particles really go: the render path's own vertex math is the GPU's, so read the frame from above + the side.
	const emitter = await mk('Emitter', 'Circle', [0, 2, -8]);
	await call('update_objects', { updates: [{ uuid: emitter, rotation: [-Math.PI / 2, 0, 0] }] });
	const fx = await call('create_flow_nodes', { graph: emitter, text: 'n1 = particle {space: "world", mode: "continuous", gravity: -2, speed: 2, spread: 5}' });
	const nodeId = fx?.result?.created?.[0]?.id;
	h.check(fx?.type === 'result' && !!nodeId, `particle node on a turned Circle (${JSON.stringify(fx).slice(0, 180)})`);
	const entries = () => A.page.evaluate(() => window.__tp.test.v1.particleRuntime.particleEntries());
	await h.eventually(entries, (e) => e.some((x) => x.uuid === emitter), 'the emitter is live', 15000);
	const e0 = (await entries()).find((e) => e.uuid === emitter) ?? null;
	h.check(e0?.space === 'world' && e0?.aimWorld === 1, `world space through the tool aims with world axes (${JSON.stringify(e0).slice(0, 200)})`);

	await del([emitter]);

	// The pixels: a tight bright cone on a Circle turned -90 about Z, so its local up is the world's +X (sideways on any
	// camera that looks along the ground; turning about X would aim it away from the camera, which perspective shows as up).
	const sparks = async (name, data) => {
		const id = await mk(name, 'Circle', [20, 3, 0]);
		await call('update_objects', { updates: [{ uuid: id, rotation: [0, 0, -Math.PI / 2], scale: [0.05, 0.05, 0.05] }] });
		await call('create_flow_nodes', { graph: id, text: `n1 = particle ${JSON.stringify({ space: 'world', mode: 'continuous', shape: 'cone', angle: 4, radius: 0.01, count: 200, lifetime: 2, size: 0.3, sizeStart: 0.3, sizeEnd: 0.3, drag: 0, turbulence: 0, blending: 'normal', colorStart: '#00ff00', colorEnd: '#00ff00', ...data })}` });
		await wait(5000);
		const shot = await call('screenshot', { view: 'focus', uuid: id, size: 512 });
		const r = await A.page.evaluate(async (b64) => {
			const img = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
			const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
			c.drawImage(img, 0, 0);
			const d = c.getImageData(0, 0, img.width, img.height).data;
			let n = 0, sx = 0, sy = 0;
			for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
				const i = (y * img.width + x) * 4;
				if (d[i + 1] > 150 && d[i] < 110 && d[i + 2] < 110) { n++; sx += x; sy += y; }
			}
			return { n, x: n ? sx / n / img.width : null, y: n ? sy / n / img.height : null };
		}, shot?.result?.image?.data ?? '');
		await del([id]);
		await wait(300);
		return r;
	};
	const up = await sparks('AimWorld', { speed: 2, gravity: 0 });
	const away = await sparks('AimEmitter', { speed: 2, gravity: 0, aim: 'emitter' });
	const down = await sparks('Fall', { speed: 0.01, gravity: -2, aim: 'emitter' });
	console.log('MEASURE ' + JSON.stringify({ particles: { up, away, down } }));
	h.check(up.n > 0 && up.y < 0.45 && Math.abs(up.x - 0.5) < 0.1, `aim world: the sparks go straight UP on screen (${JSON.stringify(up)})`);
	h.check(away.n > 0 && Math.abs(away.x - 0.5) > 0.1 && away.y > up.y + 0.05, `aim emitter: they follow the turned object sideways instead (${JSON.stringify(away)})`);
	h.check(down.n > 0 && down.y > 0.55 && Math.abs(down.x - 0.5) < 0.1, `gravity pulls DOWN on screen whatever the emitter's turn (${JSON.stringify(down)})`);

	// ---- 8 ----------------------------------------------------------------------------------------------------
	const scripted = await mk('Scripted', 'Box', [6, 1, 0]);
	const sc = await call('create_flow_nodes', { graph: scripted, text: 'n1 = script {code: "object.rotation.y = 1.25; object.material.color.setRGB(1, 0, 0); object.material.roughness = 0.11;"}' });
	h.check(sc?.type === 'result' && !!sc.result?.created?.[0]?.id, `script node made (${JSON.stringify(sc).slice(0, 240)})`);
	const look = () => A.page.evaluate((id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', id);
		return { ry: o.rotation.y, color: o.material?.color?.getHexString?.(), rough: o.material?.roughness };
	}, scripted);
	for (let i = 0; i < 30 && Math.abs((await look()).ry - 1.25) > 0.01; i++) await wait(1000);
	const seen = await look();
	console.log('MEASURE ' + JSON.stringify({ script: seen, errors: await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((v) => r(v))())) }));
	h.check(Math.abs(seen.ry - 1.25) < 0.01, `a script sets object.rotation (${seen.ry})`);
	h.check(seen.color === 'ff0000' && Math.abs(seen.rough - 0.11) < 0.01, `a script sets object.material (${seen.color}, ${seen.rough})`);

	const unwired = await call('create_flow_nodes', { graph: 'scene', text: 'n1 = script {code: "object.rotation.y = 1;"}' });
	h.check(/drives nothing/.test(unwired?.result?.warning ?? ''), `a script wired to nothing warns (${JSON.stringify(unwired?.result?.warning).slice(0, 160)})`);
	const replacing = await call('create_flow_nodes', { graph: scripted, text: 'n1 = script {code: "object.material = null;"}' });
	h.check(/object\.material cannot be replaced/.test(replacing?.result?.warning ?? ''), 'a script replacing the material warns');
	const failing = await call('create_flow_nodes', { graph: scripted, text: 'n1 = script {code: "throw new Error(\\"boom\\");"}' });
	h.check(!!failing?.result?.created?.[0]?.id, 'a failing script');
	await h.eventually(async () => (await call('status', {}, 'read'))?.result?.scriptErrors ?? [], (r) => r.some((e) => /boom/.test(e.message)), 'status.scriptErrors names the failing script', 30000);

	// ---- 9: a script's pose restarts from the base every frame -------------------------------------------------
	const poseOf = (id) => A.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', uuid);
		return { y: o.position.y, ry: o.rotation.y };
	}, id);
	const listed = async (id) => (await call('list_scene', { name: '*' }, 'read'))?.result?.objects?.find((o) => o.uuid === id);
	const moved = async (id, read, tries = 40) => {
		const first = await read(id);
		for (let i = 0; i < tries; i++) {
			await wait(500);
			const now = await read(id);
			if (JSON.stringify(now) !== JSON.stringify(first)) return { first, now };
		}
		return { first, now: first };
	};
	const stepper = await mk('Stepper', 'Box', [8, 1, 0]);
	const stepping = await call('create_flow_nodes', { graph: stepper, text: 'n1 = script {code: "object.rotation.y += 0.02;"}' });
	h.check(/will not build up/.test(stepping?.result?.warning ?? '') && /base\.rot\[1\] \+ elapsed/.test(stepping?.result?.warning ?? ''), `a += script says why it stays put (${JSON.stringify(stepping?.result?.warning).slice(0, 200)})`);
	await h.eventually(() => poseOf(stepper), (p) => Math.abs(p.ry - 0.02) < 0.001, 'a += script lands at base + 0.02', 30000);
	await wait(1500);
	const steps = [];
	for (let i = 0; i < 12; i++) {
		steps.push((await poseOf(stepper)).ry);
		await wait(250);
	}
	// an autosave parks animated objects at their base for the length of its export, so 0 is a fair reading too
	h.check(steps.every((ry) => ry < 0.021), `and it never builds up: this is the behaviour the warning describes (${steps.map((ry) => ry.toFixed(3)).join(' ')})`);
	const turner = await mk('Turner', 'Box', [10, 1, 0]);
	const turning = await call('create_flow_nodes', { graph: turner, text: 'n1 = script {code: "object.rotation.y = base.rot[1] + elapsed * 2;"}' });
	h.check(!!turning?.result?.created?.[0]?.id && !turning?.result?.warning, `the documented form does not warn (${JSON.stringify(turning?.result?.warning)})`);
	const turned = await moved(turner, poseOf);
	h.check(turned.now.ry !== turned.first.ry, `the documented form keeps turning (${turned.first.ry} -> ${turned.now.ry})`);
	const docs = await call('describe_node_types', { types: ['script'] }, 'read');
	h.check(/base\.rot\[1\] \+ elapsed \* speed/.test(JSON.stringify(docs?.result ?? '')), 'describe_node_types gives the form');
	const scriptErrs = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((v) => r(v))()));
	h.check(!scriptErrs[turning?.result?.created?.[0]?.id], `the documented form runs without an error (${JSON.stringify(scriptErrs).slice(0, 160)})`);

	// ---- 10: a Spin stays inside a turn; list_scene and update_objects work on the authored pose ----------------
	const spinner = await mk('Spinner', 'Box', [12, 2, 0]);
	await call('update_objects', { updates: [{ uuid: spinner, rotation: [0, 0.5, 0] }] });
	await call('create_flow_nodes', { graph: spinner, text: 'n1 = spin {axis: "y", speed: 40}' });
	const spun = await moved(spinner, poseOf);
	h.check(spun.now.ry !== spun.first.ry, `the spin runs (${spun.first.ry} -> ${spun.now.ry})`);
	let widest = 0;
	for (let i = 0; i < 10; i++) {
		widest = Math.max(widest, Math.abs((await poseOf(spinner)).ry - 0.5));
		await wait(150);
	}
	console.log('MEASURE ' + JSON.stringify({ spinWidest: widest }));
	h.check(widest < Math.PI * 2, `the angle a spin adds stays inside one turn (${widest})`);
	const spinRow = await listed(spinner);
	h.check(spinRow?.animated === true && spinRow.rotation[1] === 0.5, `list_scene gives a spinning object's authored rotation (${JSON.stringify(spinRow?.rotation)}, animated ${spinRow?.animated})`);
	h.check(typeof spinRow?.live?.rotation?.[1] === 'number', `and this frame beside it (${JSON.stringify(spinRow?.live?.rotation)})`);

	const bouncer = await mk('Bouncer', 'Box', [14, 3, 0]);
	const bounceMade = await call('create_flow_nodes', { graph: bouncer, text: 'n1 = bounce {amplitude: 1, speed: 3}' });
	const bounceId = bounceMade?.result?.created?.[0]?.id;
	const bounced = await moved(bouncer, poseOf);
	h.check(bounced.now.y !== bounced.first.y, `the bounce runs (${bounced.first.y} -> ${bounced.now.y})`);
	await h.eventually(() => poseOf(bouncer), (p) => Math.abs(p.y - 3) > 0.05, 'caught off its base', 30000);
	const rotated = await call('update_objects', { updates: [{ uuid: bouncer, rotation: [0, 1, 0] }] });
	h.check(rotated?.type === 'result' && !rotated.result?.error, 'a rotation-only update of a bouncing object');
	const bounceRow = await listed(bouncer);
	h.check(bounceRow?.position?.[1] === 3 && bounceRow.rotation[1] === 1, `it keeps its authored height: nothing baked (${JSON.stringify(bounceRow?.position)}, ${JSON.stringify(bounceRow?.rotation)})`);
	const placed = await call('update_objects', { updates: [{ uuid: bouncer, position: [14, 5, 0] }] });
	h.check(placed?.type === 'result', 'a position update of a bouncing object');
	h.check((await listed(bouncer))?.position?.[1] === 5, 'it lands in the authored pose');
	await h.eventually(() => poseOf(bouncer), (p) => Math.abs(p.y - 5) <= 1.01 && Math.abs(p.y - 5) > 0.05, 'and the bounce carries on around it', 30000);
	await call('update_flow_nodes', { graph: bouncer, remove: [bounceId] });
	await h.eventually(() => poseOf(bouncer), (p) => p.y === 5 && p.ry === 1, 'with the effect gone it stands exactly at the authored pose', 30000);
	h.check((await listed(bouncer))?.animated === undefined, 'and no longer reads as animated');

	h.check(h.pageErrors(A).length === 0, `no page errors (${h.pageErrors(A).slice(0, 3)})`);
	// ---- 17: a framed shot is 4:3, from any angle, and says which camera it used -------------------------------------
	const eyeBefore = await A.page.evaluate(() => { let c; window.__tp.test.v1.globalCamera.subscribe((x) => (c = x))(); return c.position.toArray().concat(c.quaternion.toArray()); });
	const shotOf = async (args) => (await call('screenshot', { size: 512, ...args }, 'read'))?.result;
	const shotA = await mk('ShotA', 'Box', [40, 1, 0]);
	const shotB = await mk('ShotB', 'Box', [46, 1, 0]);
	const isoShot = await shotOf({ view: 'iso' });
	h.check(isoShot?.width === 512 && isoShot?.height === 384, `iso is 4:3 whatever the canvas (${isoShot?.width}x${isoShot?.height})`);
	h.check(isoShot?.camera?.subject?.kind === 'scene' && isoShot?.camera?.position?.length === 3 && isoShot?.camera?.fov > 0, `and says its camera (${JSON.stringify(isoShot?.camera)?.slice(0, 160)})`);
	const canvasAspect = await A.page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); return r.domElement.width / r.domElement.height; });
	const nowShot = await shotOf({ view: 'current' });
	h.check(Math.abs(nowShot?.width / nowShot?.height - canvasAspect) < 0.02, `current keeps the canvas shape (${nowShot?.width}x${nowShot?.height}, canvas ${canvasAspect.toFixed(2)})`);
	const square = await shotOf({ view: 'top', aspect: '1:1' });
	h.check(square?.width === 512 && square?.height === 512, 'aspect 1:1 is square');
	const both = await shotOf({ uuids: [shotA, shotB], from: 'left' });
	h.check(both?.camera?.subject?.names?.join() === 'ShotA,ShotB', `uuids frame them all (${JSON.stringify(both?.camera?.subject)})`);
	h.check(Math.abs(both?.camera?.target?.[0] - 43) < 0.01 && both?.camera?.position?.[0] < 43, `from left stands on the left of their middle (${JSON.stringify(both?.camera)?.slice(0, 120)})`);
	const closer = await shotOf({ uuids: [shotA, shotB], from: 'left', zoom: 2 });
	h.check(closer?.camera?.position?.[0] > both?.camera?.position?.[0], 'zoom stands closer');
	const angled = await shotOf({ uuid: shotA, from: { yaw: 90, pitch: 0 } });
	h.check(angled?.camera?.position?.[0] > 40 && Math.abs(angled?.camera?.position?.[2]) < 0.01, 'yaw 90 is the right side');
	const free = await shotOf({ camera: { position: [40, 5, 12], target: [40, 1, 0] } });
	h.check(free?.camera?.position?.join() === '40,5,12' && free?.camera?.target?.join() === '40,1,0', `a free camera is used as given (${JSON.stringify(free?.camera)?.slice(0, 100)})`);
	const noSuch = await call('screenshot', { uuids: ['not-there'] }, 'read');
	h.check(/not in the scene: not-there/.test(noSuch?.error?.message ?? ''), `a missing uuid is named (${noSuch?.error?.message})`);
	const eyeAfter = await A.page.evaluate(() => { let c; window.__tp.test.v1.globalCamera.subscribe((x) => (c = x))(); return c.position.toArray().concat(c.quaternion.toArray()); });
	h.check(JSON.stringify(eyeBefore) === JSON.stringify(eyeAfter), "nobody's view moved");

	// ---- 15+16: a script's elapsed, next to time ---------------------------------------------------------------------
	const clockBox = await mk('ClockBox', 'Box', [0, 6, 30]);
	const clockNode = await call('create_flow_nodes', { graph: clockBox, text: 'n1 = script {code: "object.position.y = elapsed; object.rotation.y = time;"}' });
	h.check(clockNode?.type === 'result' && !JSON.stringify(clockNode.result).includes('error'), `a script reading elapsed and time is accepted (${JSON.stringify(clockNode?.result)?.slice(0, 120)})`);
	const clocks = () => poseOf(clockBox).then((p) => ({ elapsed: p.y, time: p.ry }));
	await h.eventually(clocks, (c) => c.time > 0 && c.elapsed > 0, 'in the editor both clocks run', 30000);
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	const atPlay = await clocks();
	await h.eventually(clocks, (c) => c.elapsed >= 0 && c.elapsed < 20 && c.elapsed !== atPlay.elapsed, 'after Play, elapsed starts near 0', 15000);
	const inPlay = await clocks();
	h.check(inPlay.elapsed < 20, `elapsed is small (${inPlay.elapsed}), time is not asked to be (${inPlay.time})`);
	await h.eventually(clocks, (c) => c.elapsed > inPlay.elapsed, 'and it counts up', 15000);
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(null));
	const oldStyle = await mk('OldStyleBox', 'Box', [4, 6, 30]);
	await call('create_flow_nodes', { graph: oldStyle, text: 'n1 = script {code: "const elapsed = 2; object.position.y = elapsed;"}' });
	await h.eventually(() => poseOf(oldStyle), (p) => p.y === 2, "an older script's own const elapsed still works", 15000);
	const particleCard = await call('describe_node_types', { types: ['particle'] }, 'read');
	h.check(/world Y/.test(JSON.stringify(particleCard?.result ?? '')) && /negative falls/.test(JSON.stringify(particleCard?.result ?? '')), 'describe_node_types says which way particle gravity goes');

	// ---- 11: physics inside a group ------------------------------------------------------------------------------
	const door = await mk('GroupedDoor', 'Box', [0, 6, 20]);
	const ball = await mk('GroupedBall', 'Sphere', [2, 6, 20]);
	const grouped = await call('group_objects', { name: 'Doorway', memberUuids: [door, ball] });
	const groupId = grouped?.result?.uuid ?? grouped?.result?.group ?? grouped?.result?.groupUuid;
	h.check(!!groupId, `the door and the ball are grouped (${JSON.stringify(grouped?.result)?.slice(0, 160)})`);
	const nestedSet = await call('set_physics', { updates: [{ uuid: door, mode: 'dynamic', mass: 1 }, { uuid: ball, mode: 'dynamic', mass: 1 }] });
	h.check(/will not simulate/.test(JSON.stringify(nestedSet?.result?.updated?.[0]?.warning ?? '')), `set_physics says a body inside a group will not simulate (${JSON.stringify(nestedSet?.result?.updated?.[0])?.slice(0, 200)})`);
	const nestedRow = await listed(door);
	h.check(nestedRow?.physics === 'dynamic' || nestedRow?.physics?.mode === 'dynamic', 'list_scene shows it dynamic');
	await call('control_simulation', { action: 'stop' });
	const wrongStart = await call('control_simulation', { action: 'start' });
	const startWords = wrongStart?.error?.message ?? wrongStart?.result?.warning ?? '';
	h.check(/GroupedDoor/.test(startWords) && /inside a group/.test(startWords) && !/no object has physics/.test(startWords), `the start names them, and does not say nothing has physics (${startWords.slice(0, 200)})`);
	await call('control_simulation', { action: 'stop' });
	await call('update_objects', { updates: [{ uuid: ball, parentUuid: 'root' }] });
	const started = await call('control_simulation', { action: 'start' });
	h.check(started?.result?.simulating === true, `moved out of the group, it starts (${JSON.stringify(started).slice(0, 200)})`);
	h.check(/GroupedDoor/.test(started?.result?.warning ?? '') && !/GroupedBall/.test(started?.result?.warning ?? ''), `and still names the one left inside (${started?.result?.warning?.slice(0, 160)})`);
	await call('control_simulation', { action: 'stop' });

	// ---- 12: a blip is not another tab --------------------------------------------------------------------------
	const keeps = hello?.keepsCalls === true;
	h.check(keeps, 'the tab tells the relay it keeps its calls across a blip');
	const before = relay.frames.length;
	const slow = (async () => {
		relay.call('blip', 'wait_for_edit', { timeout_ms: 4000 }, 'read');
		return relay.answer('blip', 30000);
	})();
	await wait(300);
	relay.drop(4000);
	const blipAnswer = await slow;
	h.check(blipAnswer?.type === 'result', `a call in flight when the link dropped still answers once it is back (${JSON.stringify(blipAnswer).slice(0, 160)})`);
	h.check(relay.frames.slice(before).some((x) => x.f.type === 'hello'), 'the same tab paired again');

	// ---- 13: a dial nothing answers -----------------------------------------------------------------------------
	await A.page.evaluate(() => {
		let link;
		window.__tp.test.v1.peers.subscribe((v) => (link = v))();
		const socket = link.peer.socket;
		const send = socket.send;
		window.__restoreOffers = () => (socket.send = send);
		socket.send = function (data) {
			if (String(data?.type).toUpperCase() !== 'OFFER') return send.call(this, data);
			window.__offersDropped = (window.__offersDropped ?? 0) + 1;
		};
	});
	const silentJoin = (async () => {
		relay.call('js', 'join_session', { link: origin + '/#QQQ77' });
		return relay.answer('js', 60000);
	})();
	await A.page.locator('#confirm-connector-join').waitFor({ state: 'visible', timeout: 10000 });
	await A.page.locator('#confirm-dialog-join').click();
	const silentAt = Date.now();
	const silentAnswer = await silentJoin;
	h.check((await A.page.evaluate(() => window.__offersDropped)) > 0, 'premise: the dial reached signaling and nothing came back');
	h.check(silentAnswer?.type === 'error' || silentAnswer?.result?.joining === true, `signaling says nothing: no false success (${JSON.stringify(silentAnswer).slice(0, 160)})`);
	await h.eventually(async () => (await call('status', {}, 'read'))?.result, (s) => s?.waiting === false && s?.lastJoinResult?.state === 'failed', 'and it ends, so waiting does not stay on', 60000);
	console.log('MEASURE ' + JSON.stringify({ silentDialEndsMs: Date.now() - silentAt }));
	await A.page.evaluate(() => window.__restoreOffers());

	// ---- 14: status names a tool whose code will not load ---------------------------------------------------------
	const lean = (await call('status', {}, 'read'))?.result;
	h.check(!(lean?.missingTools ?? []).some((m) => m.name === 'animate_parts'), 'with its code loading, animate_parts is not reported');
	const C = await h.setupPageQuiet(browser, 'C', [A]);
	await C.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relayC = await fakeRelay(C.page);
	await installProvider(C.page);
	await C.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(C), (x) => x === 'connected', 'the second tab connects', 30000);
	// what a tab left open across a release meets: chunks it has not loaded yet are gone. Built chunk names are hashes,
	// so everything after the connect is refused, not one file by name
	await C.page.route(/animateParts|\/_app\/immutable\/(chunks|nodes|entry)\//, (route) => route.abort('failed'));
	relayC.call('stC', 'status', {}, 'read');
	const stC = (await relayC.answer('stC'))?.result;
	const loadGap = (stC?.missingTools ?? []).find((m) => m.name === 'animate_parts');
	h.check(/could not be loaded/.test(loadGap?.reason ?? '') && /reload/.test(loadGap?.reason ?? ''), `status names a tool whose code will not load, and says to reload (${JSON.stringify(loadGap)})`);

	await h.finish(browser);
});
