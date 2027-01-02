// WORLD SOUNDS: steps and hits are heard by the surface they land on. Nothing is played out loud: the pages are headless and the
// suite reads what the runtime played (worldSoundDebug) and renders sounds offline.
//   1  a fresh page loads none of it
//   2  every surface renders: a sound at once, never clipped, recorded takes start where the table says
//   3  hits: a crate dropped on metal and one on grass sound of what they met, here and on the page that only watches
//   4  a pile that rests is silent
//   5  walking over six floors: each gives its own steps; a silent one gives none
//   6  On Impact says how hard and on what, On Step counts, on both pages
//   7  the switch off (an old scene): the same drop is silent
//   8  a thing with a sound of its own plays that, on the other page too
//   9  version, loudness, pitch and softness, of a thing and of the scene, on both pages; no file loads that nobody asked for
const h = require('./helpers.cjs');
const tp = (p, fn, arg) => p.page.evaluate(fn, arg);
const FLOORS = ['grass', 'gravel', 'wood', 'stone', 'metal', 'water'];
const EVERY = [...FLOORS, 'sand', 'snow', 'dirt', 'glass', 'fabric', 'rubber'];

const init = () => {
	const S = window.__tp.test.v1;
	const read = (s) => {
		let v;
		s.subscribe((x) => (v = x))();
		return v;
	};
	const now = () => S.worldSound.worldSoundsNow();
	window.__ws = {
		S,
		read,
		now,
		find: (u) => read(S.objectsGroup).getObjectByProperty('uuid', u),
		heard: (since = 0) => (now()?.worldSoundDebug().last ?? []).filter((x) => x.t >= since).map(({ surface, kind, strength, t }) => ({ surface, kind, strength, t })),
		stats: () => {
			const d = now()?.worldSoundDebug();
			return d && { played: d.played, dropped: d.dropped, hits: d.hits, steps: d.steps, live: d.live, awake: d.awake };
		}
	};
};
/** boxes on A, told to B @param {any} A @param {any[]} list [name, position, scale, userData] */
const make = (A, list) =>
	tp(
		A,
		(items) => {
			const { S, read } = window.__ws;
			return items.map(([name, pos, scale, data]) => {
				S.commandsHandler.sceneCommand('/create box');
				const g = read(S.objectsGroup);
				const o = g.children[g.children.length - 1];
				o.name = name;
				o.position.set(...pos);
				o.scale.set(...scale);
				o.updateMatrix();
				const peer = read(S.peers);
				for (const [k, v] of Object.entries(data)) {
					o.userData[k] = v;
					peer?.send?.({ type: 'objectparams', parameter: k, uuid: o.uuid, [k]: v });
				}
				peer?.send?.({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
				return o.uuid;
			});
		},
		list
	);
const clock = (p) => tp(p, () => performance.now());

h.run(async () => {
	const browser = await h.launch({ args: h.AUDIO_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const takes = [];
	A.page.on('request', (r) => r.resourceType() === 'fetch' && /takes[^/]*\.mp3/.test(r.url()) && takes.push(r.url()));
	await h.connect(A, B);
	await Promise.all([tp(A, init), tp(B, init)]);
	await tp(A, () => window.__ws.S.physics.warmup().catch(() => {}));

	// ---- 1
	h.check(await tp(A, () => window.__ws.now() === null), '1.1 a page where nothing happens has not loaded the sounds');
	h.check(await tp(A, () => window.__ws.read(window.__ws.S.scenePhysics.scenePlay).worldSounds === true), '1.2 a new scene has the switch on');

	const floors = await make(A, FLOORS.map((s, i) => ['Floor ' + i, [0, -0.1, -4 * i], [4, 0.2, 4], { physics: { mode: 'static' }, surface: { type: s } }]));
	const [crateM, crateG] = await make(A, [
		['Crate one', [1, 2.5, -16], [0.5, 0.5, 0.5], { physics: { mode: 'dynamic', mass: 2, restitution: 0.3 } }],
		['Crate two', [1, 2.5, 0], [0.5, 0.5, 0.5], { physics: { mode: 'dynamic', mass: 2, restitution: 0.3 } }]
	]);
	// off to the side: a floor nothing collides with, its top 1.5 cm UNDER the built-in ground, so the ground is all a crate meets there
	const [, crateS] = await make(A, [
		['Sunk floor', [6, -0.115, 0], [2, 0.2, 2], { physics: { mode: 'static', collidesWith: [] }, surface: { type: 'sand' } }],
		['Crate three', [6, 2.5, 0], [0.5, 0.5, 0.5], { physics: { mode: 'dynamic', mass: 2, restitution: 0.3 } }]
	]);
	await h.eventually(() => tp(B, (u) => u.every((x) => window.__ws.find(x)?.userData.surface?.type), floors), (v) => v, 'setup: B has the floors with their surfaces', 20000);
	// the node: On Impact owned by crate one, On Step for any player, both in the scene graph
	await tp(A, ([u, u2]) => {
		const { S } = window.__ws;
		S.flowNodes.set([
			{ id: 'imp2', type: 'onimpact', v: 2, position: { x: 0, y: 400 }, data: { type: 'onimpact', label: 'On Impact', pulse: 0.3, minStrength: 1, direction: 'any' } },
			{ id: 'sel2', type: 'objectselector', v: 2, position: { x: 200, y: 400 }, data: { type: 'objectselector', selected: u2, pick: 'object' } },
			{ id: 'imp', type: 'onimpact', v: 2, position: { x: 0, y: 0 }, data: { type: 'onimpact', label: 'On Impact', pulse: 0.3, minStrength: 1, direction: 'any' } },
			{ id: 'sel', type: 'objectselector', v: 2, position: { x: 200, y: 0 }, data: { type: 'objectselector', selected: u, pick: 'object' } },
			{ id: 'stp', type: 'onstep', position: { x: 0, y: 200 }, data: { type: 'onstep', label: 'On Step', pulse: 0.2, who: 'player' } }
		]);
		S.flowEdges.set([{ id: 'e1', source: 'imp', target: 'sel' }, { id: 'e2', source: 'imp2', target: 'sel2' }]);
		const peer = window.__ws.read(S.peers);
		for (const node of window.__ws.read(S.flowNodes)) peer.send({ type: 'nodecreate', node });
		for (const edge of window.__ws.read(S.flowEdges)) peer.send({ type: 'edgecreate', edge });
	}, [crateM, crateS]);

	// ---- 3 (the first run loads the runtime; its sounds are read from the second on)
	await tp(A, () => window.__ws.S.physics.toggleSimulation());
	await h.eventually(() => Promise.all([A, B].map((p) => tp(p, () => !!window.__ws.now()))), (v) => v.every(Boolean), '3.0 a running simulation loads the sounds on both pages', 30000);
	await tp(A, () => window.__ws.S.physics.stopSimulation());

	// ---- 2
	const rendered = await tp(A, async (floorsOf) => {
		const m = window.__ws.now();
		const out = [];
		for (const surface of floorsOf)
			for (const [kind, strength] of [['walk'], ['run'], ['land'], ['hit', 0.1], ['hit', 1]]) for (let i = 0; i < 2; i++) out.push({ surface, kind, strength, ...(await m.renderWorldSound({ surface, kind, strength })) });
		return out;
	}, EVERY);
	const bad = rendered.filter((r) => !(r.rms > 0.0005) || !(r.onset < 0.02) || r.peak > 1);
	h.check(rendered.length === 120 && !bad.length, `2.1 all twelve surfaces make every step and hit, within 20 ms, not clipped (${JSON.stringify(bad.slice(0, 4))})`);
	const loud = (s, k, st) => Math.max(...rendered.filter((r) => r.surface === s && r.kind === k && r.strength === st).map((r) => r.rms));
	h.check(EVERY.every((s) => loud(s, 'hit', 1) > loud(s, 'hit', 0.1)), '2.2 a hard hit is louder than a light one on every surface');
	const ms = rendered.map((r) => r.ms).sort((a, b) => a - b);
	console.log(`MEASURE build of one sound: median ${ms[60].toFixed(2)} ms, worst ${ms[119].toFixed(2)} ms (this machine)`);
	h.check(takes.length === 1, `2.3 the takes were fetched once (${takes.length})`);

	const t = await Promise.all([clock(A), clock(B)]);
	await tp(A, () => window.__ws.S.physics.toggleSimulation());
	await A.page.waitForTimeout(3500);
	const [ha, hb] = await Promise.all([A, B].map((p, i) => tp(p, (since) => window.__ws.heard(since), t[i])));
	const first = (list, s) => list.find((x) => x.kind === 'hit' && x.surface === s);
	h.check(!!first(ha, 'metal') && !!first(ha, 'grass') && !!first(ha, 'wood'), `3.1 A hears metal, grass and the crates' wood (${ha.map((x) => x.surface).join(' ')})`);
	h.check(!!first(hb, 'metal') && !!first(hb, 'grass'), `3.2 B, who only watches, hears metal and grass too (${hb.map((x) => x.surface).join(' ')})`);
	const [sa, sb] = [first(ha, 'metal')?.strength, first(hb, 'metal')?.strength];
	h.check(Math.abs(sa - sb) < 0.15, `3.3 about as hard on both (${sa?.toFixed(2)} and ${sb?.toFixed(2)})`);
	h.check(Math.max(...ha.filter((x) => x.surface === 'metal').map((x) => x.strength)) === sa, '3.4 the first hit is the loudest');

	h.check(!!first(ha, 'sand') && !!first(hb, 'sand') && !ha.some((x) => x.surface === 'stone'), `3.5 a floor level with the ground (within 2 cm) is what a crate sounds of (A ${ha.map((x) => x.surface).join(' ')}; B ${hb.map((x) => x.surface).join(' ')})`);

	// ---- 6a
	const imp = await Promise.all([A, B].map((p) => tp(p, () => ['strength', 'surface'].map((k) => window.__ws.S.flowRuntime.nodeValueOf('imp', k)))));
	h.check(imp[0][0] > 1 && imp[0][1] === 'metal' && JSON.stringify(imp[0]) === JSON.stringify(imp[1]), `6.1 On Impact: strength and surface, the same on both (${JSON.stringify(imp)})`);
	const sunk = await tp(A, () => window.__ws.S.flowRuntime.nodeValueOf('imp2', 'surface'));
	h.check(sunk === 'sand', `6.1b and it names that floor, not the ground (${sunk})`);
	await tp(A, () => window.__ws.S.physics.stopSimulation());

	// ---- 4
	await make(A, Array.from({ length: 20 }, (_, i) => ['Pile ' + i, [-1 + (i % 4) * 0.52, 0.26 + Math.floor(i / 4) * 0.505, -12], [0.5, 0.5, 0.5], { physics: { mode: 'dynamic', mass: 1 } }]));
	await tp(A, () => window.__ws.S.physics.toggleSimulation());
	await A.page.waitForTimeout(4000);
	const rest0 = await Promise.all([A, B].map((p) => tp(p, () => window.__ws.stats())));
	await A.page.waitForTimeout(10000);
	const rest1 = await Promise.all([A, B].map((p) => tp(p, () => window.__ws.stats())));
	h.check(rest1[0].awake && rest1.every((s, i) => s.played === rest0[i].played), `4.1 a pile of 20 at rest is silent for 10 s on both (${rest0.map((s) => s.played)} -> ${rest1.map((s) => s.played)})`);
	await tp(A, () => window.__ws.S.physics.stopSimulation());

	// ---- 5
	await tp(A, (u) => window.__ws.S.worldSound.worldSoundsNow() && (window.__ws.find(u).userData.surface = { type: 'silent' }), floors[3]);
	await tp(A, () => {
		const { S } = window.__ws;
		S.scenePhysics.setScenePhysics({ play: { simOnPlay: false, spawn: { position: [-1.6, 0.05, 1.5], yaw: 0 } } });
		S.isLocked.set(true);
	});
	await A.page.waitForTimeout(1500);
	// when the walker's first step past the last floor (z = -22) fell: this player's own steps are played "right here", so what
	// was heard has no place in it
	await tp(A, () => {
		const m = window.__ws.now();
		const node = m.listeners.step;
		m.listeners.step = (s) => {
			if (s.who === 'player' && s.at[2] <= -22) window.__ws.off ??= performance.now();
			node?.(s);
		};
	});
	const t5 = await clock(A);
	// a step of one's own is heard with no place, so note where the walker is at every frame (the page's own clock, as the sounds)
	await tp(A, () => {
		let cam;
		window.__ws.S.playerCam.subscribe((x) => (cam = x))();
		const path = (window.__wsPath = []);
		const p = new window.__ws.S.THREE.Vector3();
		const note = () => {
			if (window.__wsPath !== path) return;
			path.push([performance.now(), cam.getWorldPosition(p).z]);
			requestAnimationFrame(note);
		};
		note();
	});
	await A.page.keyboard.down('KeyW');
	const end = await h.eventually(
		() => tp(A, () => {
			let c;
			window.__ws.S.playerCam.subscribe((x) => (c = x))();
			return c?.getWorldPosition ? c.getWorldPosition(new window.__ws.S.THREE.Vector3()).z : 0;
		}),
		(z) => z < -21,
		'5.0 the player walked over all six floors',
		60000
	);
	await A.page.keyboard.up('KeyW');
	void end;
	// only while still over the floors: on a slow machine the key comes up late and the next steps are on the bare ground
	const steps = (await tp(A, (since) => window.__ws.heard(since).filter((x) => x.t < (window.__ws.off ?? Infinity)), t5)).filter((x) => x.kind !== 'hit');
	const path = await tp(A, () => {
		const out = window.__wsPath;
		window.__wsPath = null;
		return out;
	});
	const zAt = (t) => path.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a))[1];
	const order = steps.map((x) => x.surface).filter((s, i, l) => s !== l[i - 1]);
	h.check(['grass', 'gravel', 'wood', 'metal', 'water'].every((s) => order.includes(s)) && !steps.some((x) => x.surface === 'stone'), `5.1 every floor its own steps, the silent one none (${order.join(' ')})`);
	// what a walker hears: steps come on from the start to the last floor, never a hole where one should be (a running stride here is
	// about 1.4 m, a slow frame adds a little, a lost step doubles it) and never two on top of each other; the silent floor does not count
	const z = [1.5, ...steps.map((x) => zAt(x.t)), -21];
	const silent = (from, to) => Math.max(0, Math.min(from, -10) - Math.max(to, -14));
	const holes = z.slice(1).map((to, i) => z[i] - to - silent(z[i], to));
	const apart = z.slice(2, -1).map((to, i) => z[i + 1] - to);
	h.check(Math.max(...holes) < 2.5 && Math.min(...apart) > 0.5, `5.2 a step every stride, start to end (${steps.length} steps, longest without one ${Math.max(...holes).toFixed(2)} m, closest two ${Math.min(...apart).toFixed(2)} m)`);
	const stp = await Promise.all([A, B].map((p) => tp(p, () => [window.__ws.S.flowRuntime.nodeValueOf('stp', 'speed'), window.__ws.S.flowRuntime.nodeValueOf('stp', 'surface')])));
	h.check(stp[0][0] > 0.3 && !!stp[0][1] && JSON.stringify(stp[0]) === JSON.stringify(stp[1]), `6.2 On Step: speed and surface, the same on both (${JSON.stringify(stp)})`);
	await tp(A, () => window.__ws.S.isLocked.set(false));

	// ---- 8: a sound of its own, from A's library, heard on B once the file is there; it opens with 0.3 s of silence
	const own = await tp(A, async (u) => {
		const { S, now, find } = window.__ws;
		const rate = 22050, n = Math.round(rate * 0.6), pcm = new DataView(new ArrayBuffer(44 + n * 2));
		const text = (at, s) => [...s].forEach((c, i) => pcm.setUint8(at + i, c.charCodeAt(0)));
		text(0, 'RIFF'), pcm.setUint32(4, 36 + n * 2, true), text(8, 'WAVEfmt '), pcm.setUint32(16, 16, true), pcm.setUint16(20, 1, true), pcm.setUint16(22, 1, true);
		pcm.setUint32(24, rate, true), pcm.setUint32(28, rate * 2, true), pcm.setUint16(32, 2, true), pcm.setUint16(34, 16, true), text(36, 'data'), pcm.setUint32(40, n * 2, true);
		for (let i = 0; i < n; i++) pcm.setInt16(44 + i * 2, i < rate * 0.3 ? 0 : 9000 * Math.sin(i * 0.2), true);
		const item = await S.explorer.addItemFromBytes(pcm.buffer, 'knock.wav');
		const it = item?.hash ? item : S.explorer.itemByHash(await S.explorer.hashBytes(pcm.buffer));
		const m = await S.worldSound.surfaceWrite();
		m.setSurface(u, { hits: { hash: it.hash, name: it.name } });
		await now().preview(find(u), 'hit');
		return { tag: find(u).userData.surface, last: now().worldSoundDebug().last.at(-1) };
	}, floors[4]);
	h.check(own.tag?.hits?.name === 'knock.wav' && own.tag.type === 'metal' && own.last?.own === true, `8.1 A's own sound is played for hits on the metal floor (${JSON.stringify(own.tag?.hits?.name)})`);
	const stepped = await tp(A, async (u) => {
		const since = performance.now();
		await window.__ws.now().preview(window.__ws.find(u), 'walk');
		await new Promise((r) => setTimeout(r, 1700)); // four steps, 480 ms apart
		const heard = window.__ws.now().worldSoundDebug().last.filter((x) => x.t >= since);
		return { kind: [...new Set(heard.map((x) => x.kind))].join(), own: heard.some((x) => x.own), n: heard.length };
	}, floors[4]);
	h.check(stepped.kind === 'walk' && stepped.own === false && stepped.n === 4, `8.1b Try steps plays four steps with the sound of the surface (${JSON.stringify(stepped)})`);
	await h.eventually(() => tp(B, async (u) => {
		await window.__ws.now().preview(window.__ws.find(u), 'hit');
		return window.__ws.now().worldSoundDebug().last.at(-1)?.own;
	}, floors[4]), (v) => v === true, '8.2 B fetches the file and plays it too', 30000);
	const kept = (await tp(B, () => window.__ws.now().worldSoundDebug())).own;
	h.check(kept.ready === 1 && kept.seconds[0] < 0.35, `8.3 only the part that is played is kept (${JSON.stringify(kept)})`);
	const more = await tp(A, async (u) => {
		const { S, now, find } = window.__ws;
		const m = await S.worldSound.surfaceWrite();
		const heard = async (bytes, name) => {
			await S.explorer.addItemFromBytes(bytes, name);
			m.setSurface(u, { hits: { hash: await S.explorer.hashBytes(bytes), name } });
			await now().preview(find(u), 'hit');
			return now().worldSoundDebug().last.at(-1)?.own;
		};
		// 20 quiet seconds, 8 bit at 8 kHz
		const n = 160000, wav = new DataView(new ArrayBuffer(44 + n));
		const text = (at, s) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
		text(0, 'RIFF'), wav.setUint32(4, 36 + n, true), text(8, 'WAVEfmt '), wav.setUint32(16, 16, true), wav.setUint16(20, 1, true), wav.setUint16(22, 1, true);
		wav.setUint32(24, 8000, true), wav.setUint32(28, 8000, true), wav.setUint16(32, 1, true), wav.setUint16(34, 8, true), text(36, 'data'), wav.setUint32(40, n, true);
		new Uint8Array(wav.buffer, 44).fill(129);
		const long = await heard(wav.buffer, 'long.wav');
		// a recording made in the browser: its file does not say how long it is
		const ctx = new AudioContext(), to = ctx.createMediaStreamDestination(), osc = ctx.createOscillator();
		osc.connect(to), osc.start();
		const rec = new MediaRecorder(to.stream), parts = [];
		rec.ondataavailable = (e) => parts.push(e.data);
		const ended = new Promise((r) => (rec.onstop = r));
		rec.start();
		await new Promise((r) => setTimeout(r, 700));
		rec.stop();
		await ended;
		await ctx.close();
		const recorded = await heard(await new Blob(parts).arrayBuffer(), 'recorded.webm');
		return { long, recorded, own: now().worldSoundDebug().own };
	}, floors[4]);
	h.check(more.long === false && more.own.ready === 2, `8.4 a file of 20 s is not used, the kit speaks (${JSON.stringify(more)})`);
	h.check(more.recorded === true, '8.5 a recording made in the browser is');

	// ---- 9: loudness, pitch, softness and version are shared and played; the other files load only when asked for
	const plain = await tp(A, async (u) => {
		await window.__ws.now().preview(window.__ws.find(u), 'hit');
		return window.__ws.now().worldSoundDebug().last.at(-1).pitch;
	}, floors[4]);
	await tp(A, async (u) => (await window.__ws.S.worldSound.surfaceWrite()).setSurface(u, { hits: null, version: 'recorded', volume: 0.5, pitch: 12, soft: 0.5 }), floors[4]);
	const tuned = await Promise.all([A, B].map((p) => h.eventually(() => tp(p, async (u) => {
		await window.__ws.now().preview(window.__ws.find(u), 'hit');
		const d = window.__ws.now().worldSoundDebug();
		return { ...d.last.at(-1), takes: d.takes };
	}, floors[4]), (v) => v.version === 'recorded', '9.0 the version is there', 20000)));
	const got = await Promise.all([A, B].map((p) => tp(p, async (u) => {
		await window.__ws.now().preview(window.__ws.find(u), 'hit');
		const d = window.__ws.now().worldSoundDebug();
		return { ...d.last.at(-1), takes: d.takes };
	}, floors[4])));
	h.check(got.every((g) => g.version === 'recorded' && g.level === 0.5 && Math.abs(g.pitch / plain - 2) < 1e-6 && g.soft === 0.5 && g.own === false && g.takes.includes('recorded') && !g.takes.includes('generated')), `9.1 recorded, half as loud, an octave up, softer, on both; no file nobody asked for (${JSON.stringify(got[1])}, ${tuned.length})`);
	await tp(A, () => window.__ws.S.scenePhysics.setScenePhysics({ play: { soundSet: { versions: { grass: 'generated' }, quiet: ['self'] } } }));
	await h.eventually(() => tp(B, () => window.__ws.read(window.__ws.S.scenePhysics.scenePlay).soundSet?.versions?.grass), (v) => v === 'generated', "9.2 the scene's choice reaches B", 10000);
	const scened = await tp(B, async () => {
		await window.__ws.now().previewSurface('grass', 'hit');
		const d = window.__ws.now().worldSoundDebug();
		return { version: d.last.at(-1)?.version, surface: d.last.at(-1)?.surface, takes: d.takes };
	});
	h.check(scened.version === 'generated' && scened.surface === 'grass' && scened.takes.includes('generated'), `9.3 and is what B hears (${JSON.stringify(scened)})`);
	await tp(A, () => window.__ws.S.scenePhysics.setScenePhysics({ play: { soundSet: null } }));

	// ---- 7
	await tp(A, () => window.__ws.S.scenePhysics.setScenePhysics({ play: { worldSounds: false } }));
	await h.eventually(() => tp(B, () => window.__ws.read(window.__ws.S.scenePhysics.scenePlay).worldSounds !== true), (v) => v, '7.0 the switch reaches B', 10000);
	// lifted again: a stopped simulation leaves things where they fell
	await tp(A, (list) => {
		const { S, read, find } = window.__ws;
		for (const u of list) {
			const o = find(u);
			o.position.y = 2.5;
			o.rotation.set(0, 0, 0);
			read(S.peers).send({ type: 'move', uuid: u, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
		}
	}, [crateM, crateG]);
	await h.eventually(() => tp(B, (u) => window.__ws.find(u).position.y, crateG), (y) => y > 2, '7.0 lifted on both', 10000);
	const before = await Promise.all([A, B].map((p) => tp(p, () => window.__ws.stats().played)));
	await tp(A, () => window.__ws.S.physics.toggleSimulation());
	await A.page.waitForTimeout(3500);
	const after = await Promise.all([A, B].map((p) => tp(p, () => window.__ws.stats().played)));
	const fell = await tp(A, (u) => window.__ws.find(u).position.y < 1, crateG);
	h.check(fell && before.join() === after.join(), `7.1 switched off, the same drop is silent on both (${before} -> ${after})`);
	await tp(A, () => window.__ws.S.physics.stopSimulation());
	await h.finish(browser);
});
