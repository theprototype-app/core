// HAIR COLOURS BY HAND (userData.hair.map, src/lib/hair/hairMap.js): one string in the hair record, drawn by every screen.
//   1. a part coloured by name is drawn, here and on the peer
//   2. a stroke reaches the peer while it is drawn and is ONE undo step; a dropped one leaves nothing, on either side
//   3. another haircut keeps the colours
//   4. who joins later sees them
//   5. they are in a save, and there again after a real reload
//   6. all colours off: the picture from before
//   7. a head coloured in one layer has the program without the others; the first highlight brings that one, and is drawn
//   8. (a dev server) what the skin under strands reads, worked out beforehand, is what the shader of all layers makes of each place
//   9. a long head with pink tips and highlights, cut to Short: in the first picture with the new strands alone its scalp has the program for clipped hair
//   APP_URL=https://theprototype.app:7208/ e2e-slot --dev $PWD 7208 -- node tests/e2e/hair-map.test.cjs
const h = require('./helpers.cjs');

/** PARTS=1,2,3: only these, for a quick look (each stands on its own after the premise and part 1) */
const PARTS = process.env.PARTS?.split(',') ?? null;
const part = (n) => !PARTS || PARTS.includes(String(n));
const PINK = '#ff2090';
const BLUE = '#1060ff';
/** a new object's colour comes from its random id, and hair with no colour of its own takes after it: a steel blue head read as blue hair, one run in eight. */
const SKIN = process.env.SKIN ?? '#f2cc8f';

/** the record's map on this screen */
const mapOf = (page) =>
	page.evaluate((name) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g?.getObjectByName(name)?.userData?.hair?.map ?? null;
	}, 'test-head');
const colour = (page, parts) => page.evaluate(async (p) => (await window.__tp.test.v1.hairActions.hairColours()).colourHair(window.__id, p), parts);
const undo = (page) => page.evaluate(() => window.__tp.test.v1.history.undo());
const steps = (page) =>
	page.evaluate(() => {
		let n = 0;
		window.__tp.test.v1.history.undoStack?.subscribe?.((x) => (n = x.length))();
		return n;
	});

/** A picture of the head from the front, on this screen: how many pixels are clearly pink, clearly blue, and hair-brown at all */
const seen = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const { THREE } = s;
		const r = read(s.globalRenderer), scene = read(s.globalScene), head = read(s.objectsGroup)?.getObjectByName('test-head');
		if (!head || !scene.getObjectByName('hair-strands')) return { pink: 0, blue: 0, strands: false };
		const at = head.getWorldPosition(new THREE.Vector3());
		const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
		cam.position.set(at.x, at.y, at.z + 4);
		cam.lookAt(at.x, at.y - 0.3, at.z);
		cam.updateMatrixWorld(true);
		const N = 160, t = new THREE.WebGLRenderTarget(N, N), old = r.getRenderTarget();
		const take = () => {
			const px = new Uint8Array(N * N * 4);
			r.setRenderTarget(t);
			r.clear();
			r.render(scene, cam);
			r.readRenderTargetPixels(t, 0, 0, N, N, px);
			r.setRenderTarget(old);
			return px;
		};
		// only what the strands themselves change: the sky and the ground have colours of their own
		const hair = [];
		scene.traverse((o) => o.name === 'hair-strands' && o.visible && hair.push(o));
		const px = take();
		for (const o of hair) o.visible = false;
		const bare = take();
		for (const o of hair) o.visible = true;
		t.dispose();
		let pink = 0, blue = 0;
		for (let i = 0; i < px.length; i += 4) {
			const [a, b, c] = [px[i], px[i + 1], px[i + 2]];
			if (Math.abs(a - bare[i]) + Math.abs(b - bare[i + 1]) + Math.abs(c - bare[i + 2]) < 12) continue;
			if (a > 40 && a > b * 2.5 && c > b * 1.6 && a > c * 1.1) pink++;
			if (c > 30 && c > a * 2.2 && c > b * 1.3) blue++;
		}
		return { pink, blue, strands: true };
	});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	/** @type {string[]} */
	const shaderErrors = [];
	const listen = (p) => p.page.on('console', (m) => /Shader Error|VALIDATE_STATUS|ERROR: 0:/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 600)));
	[A, B].forEach(listen);
	await A.page.evaluate((skin) => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((x) => (o = x))();
		o.name = 'test-head';
		o.material.color.set(skin);
		window.__id = o.uuid;
		s.selectedObjects?.set?.([]);
		o.position.set(0, 1.6, 0);
		o.updateMatrixWorld(true);
		s.hairActions.setObjectHair(o.uuid, { style: 'long' });
	}, SKIN);
	await h.connect(A, B, 1000);
	for (const p of [A, B]) await h.eventually(() => seen(p.page), (x) => x.strands, `premise: ${p === A ? 'A' : 'B'} draws the strands`, 60000);
	const plain = await seen(A.page);
	h.check(plain.pink < 60 && plain.blue < 20, `premise: nearly nothing is pink or blue yet, a glint here and there (${JSON.stringify(plain)})`);

	// ---- 1
	h.check(await colour(A.page, [{ region: 'tips', colour: PINK }]), '1. the tips take a colour');
	await h.eventually(() => seen(A.page), (x) => x.pink > 150, '1. it is drawn', 30000);
	await h.eventually(() => seen(B.page), (x) => x.pink > 150, '1. on the peer too', 30000);
	const tips = await mapOf(A.page);
	h.check(!!tips && tips.length < 30000 && tips === (await mapOf(B.page)), `1. both hold the same string (${tips?.length} letters)`);

	// ---- 2
	if (part(2)) {
	const before = await steps(A.page);
	await A.page.evaluate(async (c) => {
		const m = await window.__tp.test.v1.hairActions.hairColours();
		window.__stroke = m.strokeHair(window.__id, { colour: c, strength: 1, size: 0.6, where: 'whole', mirror: true });
		for (let i = 0; i < 12; i++) {
			window.__stroke.dab([0.5, 0.2 - i * 0.05, 0.8], 0.5);
			await new Promise((f) => setTimeout(f, 60));
		}
	}, BLUE);
	await h.eventually(() => seen(A.page), (x) => x.blue > 100, '2. a stroke is drawn as it goes', 15000);
	await h.eventually(() => seen(B.page), (x) => x.blue > 100, '2. the peer sees it before the finger lifts', 20000);
	await A.page.evaluate(() => window.__stroke.done());
	const drawn = await mapOf(A.page);
	h.check(drawn !== tips, '2. the record has it');
	await h.eventually(() => mapOf(B.page), (m) => m === drawn, '2. the peer ends with the same string', 15000);
	const after = await steps(A.page);
	if (before || after) h.check(after === before + 1, `2. one undo step for all of it (${before} to ${after})`);
	await undo(A.page);
	await h.eventually(() => mapOf(A.page), (m) => m === tips, '2. one undo takes the whole stroke back', 10000);
	await h.eventually(() => mapOf(B.page), (m) => m === tips, '2. on the peer too', 15000);
	await h.eventually(() => seen(B.page), (x) => x.blue < 20 && x.pink > 150, '2. and its picture', 15000);
	await A.page.evaluate(async (c) => {
		const m = await window.__tp.test.v1.hairActions.hairColours();
		const s = m.strokeHair(window.__id, { colour: c, strength: 1, size: 0.6, where: 'whole' });
		for (let i = 0; i < 10; i++) {
			s.dab([0.5, 0.1, 0.8], 0.5);
			await new Promise((f) => setTimeout(f, 60));
		}
		s.cancel();
	}, BLUE);
	h.check((await mapOf(A.page)) === tips, '2. a dropped stroke leaves the record as it was');
	await h.eventually(() => mapOf(B.page), (m) => m === tips, '2. and the peer, who had seen part of it', 15000);
	await h.eventually(() => seen(A.page), (x) => x.blue < 20 && x.pink > 150, '2. and the picture here', 15000);
	}

	// ---- 3
	if (part(3)) {
	await A.page.evaluate(() => window.__tp.test.v1.hairActions.setObjectHair(window.__id, { style: 'bob' }));
	h.check((await mapOf(A.page)) === tips, '3. another haircut keeps the colours');
	await h.eventually(() => seen(A.page), (x) => x.pink > 100, '3. its tips are pink', 40000);
	await h.eventually(() => seen(B.page), (x) => x.pink > 100, '3. on the peer too', 40000);
	await A.page.evaluate(() => window.__tp.test.v1.hairActions.setObjectHair(window.__id, { style: 'long' }));
	}

	// ---- 4
	if (part(4)) {
	await h.closePeer(B);
	const C = await h.setupPage(browser, 'C');
	listen(C);
	await h.connect(A, C, 1000);
	await h.eventually(() => mapOf(C.page), (m) => m === tips, '4. who joins later has the same string', 30000);
	await h.eventually(() => seen(C.page), (x) => x.pink > 150, '4. and sees the colours', 60000);
	await h.closePeer(C);
	}

	// ---- 5
	if (part(5)) {
	const id = await A.page.evaluate(async () => (await window.__tp.test.v1.sessions.saveSession('hair-colours'))?.id ?? null);
	h.check(!!id, 'premise: saved');
	await h.freshReload(A);
	await h.answerRestore(A);
	h.check((await mapOf(A.page)) === null, 'premise: the page starts empty');
	await A.page.evaluate(async (id) => {
		const s = window.__tp.test.v1;
		await s.sessions.applySession(await s.sessions.getSession(id));
	}, id);
	await h.eventually(() => mapOf(A.page), (m) => m === tips, '5. a save brings the same string back after a reload', 20000);
	await h.eventually(() => seen(A.page), (x) => x.pink > 150, '5. and it is drawn', 60000);
	}

	// ---- 7 (before 6, which takes the colours away)
	if (part(7)) {
	await A.page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		window.__id = g.getObjectByName('test-head').uuid;
	});
	/** of the strands and of the skin under them: do they read colours, and the layers over the first one */
	const reads = () => A.page.evaluate(() => {
		let g, scene, hair;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		scene.traverse((o) => o.name === 'hair-strands' && (hair = o));
		return [hair?.material, [g.getObjectByName('test-head').material].flat()[0]].map((m) => ['HS_HAND', 'HS_LAYERS', 'HS_LAID'].filter((d) => d in (m?.defines ?? {})).length).join(' ');
	});
	await h.eventually(reads, (x) => x === '1 1', '7. one layer: nothing of the others is in the programs', 30000);
	h.check(await colour(A.page, [{ region: 'all', colour: BLUE, strength: 0.9, layer: 'lights' }]), '7. the first highlights go on');
	await h.eventually(reads, (x) => x === '2 2', '7. the programs that read them come', 30000);
	await h.eventually(() => seen(A.page), (x) => x.blue > 100, '7. and they are drawn', 30000);
	await undo(A.page);
	await h.eventually(() => seen(A.page), (x) => x.blue < 20 && x.pink > 150, '7. undo: the picture from before', 20000);
	}

	// ---- 8
	if (part(8)) {
	const apart = () => A.page.evaluate(async () => {
		const s = window.__tp.test.v1, { THREE } = s;
		let r;
		s.globalRenderer.subscribe((x) => (r = x))();
		const from = (/** @type {string} */ f) => import(/* @vite-ignore */ '/src/lib/hair/' + f);
		const [{ MAP_READ }, { mapLook }, { emptyMap, colourRegion, writeMap }] = [await from('hairMapShader.js'), await from('hairMapLook.js'), await from('hairMap.js')];
		const t = new THREE.WebGLRenderTarget(48, 96, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), old = r.getRenderTarget(), out = {};
		const m = new THREE.ShaderMaterial({ defines: { HS_LAYERS: '' }, depthTest: false, uniforms: { map: { value: null }, more: { value: 2 } }, vertexShader: 'void main() { gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }',
			fragmentShader: MAP_READ + `uniform sampler2D map; uniform float more;
			void main() {
				bool veil = gl_FragCoord.y > 48.0;
				vec2 p = vec2(gl_FragCoord.x, mod(gl_FragCoord.y, 48.0)) / 48.0 - 0.5;
				float r = length(p), down = min(1.0, 2.0 * r) * 2.51327412;
				vec3 way = vec3(sin(down) * p.x / r, cos(down), sin(down) * p.y / r);
				gl_FragColor = hmAll(map, way, veil ? 0.3 : 0.0, 1.0, more, 0.5, veil ? 1.0 : hmLow(way, 0.0, 0.0), vec2(0.5), 0.08, vec2(0.5, 0.0));
			}` });
		const scene = new THREE.Scene(), quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m), px = new Float32Array(48 * 96 * 4);
		quad.frustumCulled = false;
		scene.add(quad);
		for (const [wide, name] of ['fine', 'medium', 'wide'].entries()) {
			const map = emptyMap();
			map.wide = wide;
			colourRegion(map, 'tips', { colour: '#ff2090', strength: 0.8 });
			colourRegion(map, 'left', { colour: '#1060ff', strength: 0.6 });
			colourRegion(map, 'lengths', { colour: '#ffe0a0', strength: 0.9, layer: 'lights' });
			colourRegion(map, 'face', { colour: '#ffffff', strength: 0.8, layer: 'lights' });
			colourRegion(map, 'all', { colour: '#20ff60', strength: 0.7, layer: 'inner' });
			colourRegion(map, 'front', { colour: '#ff8000', strength: 0.9, layer: 'strand' });
			const look = mapLook({}, writeMap(map)), laid = look.laid.image.data;
			m.uniforms.map.value = look.texture;
			m.uniforms.more.value = 1 + look.more;
			r.setRenderTarget(t);
			r.render(scene, new THREE.Camera());
			r.readRenderTargetPixels(t, 0, 0, 48, 96, px);
			r.setRenderTarget(old);
			const light = (/** @type {number} */ x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4), back = (/** @type {number} */ x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
			let most = 0, places = 0, most2 = 0;
			for (let i = 0; i < 48 * 96; i++) {
				if (Math.hypot((i % 48) - 23.5, (Math.floor(i / 48) % 48) - 23.5) > 24) continue;
				const a = px[i * 4 + 3], b = laid[i * 4 + 3] / 255;
				if (a > 0.1) places++;
				most2 = Math.max(most2, Math.abs(a - b) * 255);
				for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs((a > 0.004 ? back(px[i * 4 + k] / a) * a * 255 : 0) - laid[i * 4 + k]));
			}
			out[name] = { places, most: +most.toFixed(1), much: +most2.toFixed(1) };
		}
		t.dispose();
		m.dispose();
		return out;
	});
	const got = await apart();
	for (const [name, x] of Object.entries(got)) h.check(x.places > 2000 && x.most <= 3 && x.much <= 3, `8. ${name}: the skin's own picture is what the shader of all layers makes of each place ${JSON.stringify(x)}`);
	}

	// ---- 9
	if (part(9)) {
	h.check(await colour(A.page, [{ region: 'tips', colour: PINK }, { region: 'all', colour: '#ffe0a0', strength: 0.5, layer: 'lights' }]), '9. pink tips and highlights go on');
	const scalp = () => A.page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return ['HS_LAYERS', 'HS_LAID'].filter((d) => d in ([g.getObjectByName('test-head').material].flat()[0].defines ?? {})).join(' ');
	});
	await h.eventually(scalp, (x) => x === 'HS_LAID', '9. premise: under long strands the scalp has the program of its own', 30000);
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const scene = read(s.globalScene), head = read(s.objectsGroup).getObjectByName('test-head');
		const strands = () => scene.children.filter((o) => o.name === 'hair-strands' && o.visible);
		const [old] = strands(), log = (window.__cut = { frames: [], swap: 0 }), from = performance.now();
		// every picture of the scalp: whose hair is on it, and which program draws it
		const mesh = head, was = mesh.onAfterRender;
		mesh.onAfterRender = function (r, sc, cam, g, m) {
			was.apply(this, arguments);
			if (!m?.defines || r.isWebGPURenderer) return;
			const on = strands(), text = r.properties.get(m).currentProgram?.cacheKey ?? '';
			log.frames.push({ at: Math.round(performance.now() - from), alone: on.length > 0 && !on.includes(old), defines: ['HS_LAYERS', 'HS_LAID'].filter((d) => d in m.defines).join(' '), drawn: ['HS_LAYERS', 'HS_LAID'].filter((d) => text.includes(d)).join(' ') });
		};
		s.hairActions.setObjectHair(head.uuid, { style: 'short' });
	});
	await h.eventually(() => A.page.evaluate(() => window.__cut.frames.filter((f) => f.alone).length), (n) => n >= 5, '9. the short hair is on the head', 40000);
	const frames = await A.page.evaluate(() => window.__cut.frames), at = frames.findIndex((f) => f.alone), first = frames[at];
	h.check(at > 0 && frames[at - 1].drawn === 'HS_LAID', `9. premise: until then the long hair's program draws (${JSON.stringify(frames[at - 1])})`);
	h.check(first?.defines === 'HS_LAYERS' && first.drawn === 'HS_LAYERS', `9. the first picture with the short strands has the scalp of clipped hair ${JSON.stringify(first)}`);
	h.check(frames.slice(at).every((f) => f.drawn === 'HS_LAYERS'), '9. and every one after it');
	}

	// ---- 6
	await A.page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		window.__id = g.getObjectByName('test-head').uuid;
	});
	h.check(await colour(A.page, null), '6. all colours come off');
	h.check((await mapOf(A.page)) === null, '6. nothing of them is left in the record');
	await h.eventually(() => seen(A.page), (x) => x.strands && x.pink <= plain.pink + 30, '6. nor in the picture', 20000);

	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await h.finish(browser);
});
