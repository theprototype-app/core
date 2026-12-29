// THE AI'S PICTURE WHILE THE CINEMATIC VIEW IS ON, through a real connector tab (the fake relay), on a real WebGPU adapter.
// The view gives the WebGL context away while it draws, and the screenshot drew with that dead renderer: every pixel was 0.
//   1. premise: the picture before the view is switched on shows the scene
//   2. Cinematic on: current, iso, focus, a look sheet, studio, postEffects: none is one flat colour, the red box is in it
//   3. the person's view: its canvas keeps its size and still draws after the pictures
//   4. Cinematic off again: the picture is right
//   5. the same shots with the view off, then on: a rigged model's weights (red where the bone pulls, blue where it does not) and
//      bones; a selected box (no outline, no gizmo); another person (out by default, avatars: true has them); through a camera
//      object; under water and over it, wherever the person is
//   6. a light added right before the picture is in it
//   7. first colour, screenshot straight after: a head's first colour by hand is in it, in a visible and in a hidden tab
//   8. a head coloured by hand on a fresh page, the picture asked for while Cinematic is still being switched on: hair and colours are in it
//   APP_URL=https://localhost:7291/ e2e-slot ... -- env E2E_GPU=1 node tests/e2e/connector-shot-cinematic.test.cjs   (SHOTS=<dir> keeps the pictures,
//   ROWS=shots,rig,people,water,light,colour,first = only those parts, each stands on its own: one browser each, side by side)
const h = require('./helpers.cjs');
const fs = require('fs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');
/** which parts run @param {string} part */
const has = (part) => !process.env.ROWS || process.env.ROWS.split(',').includes(part);
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

/** the first picture anywhere in an answer @param {any} v @returns {string | null} */
function pictureIn(v) {
	if (typeof v === 'string') return /^data:image\//.test(v) ? v : null;
	if (!v || typeof v !== 'object') return null;
	if (typeof v.data === 'string' && /^image\//.test(String(v.mimeType ?? ''))) return `data:${v.mimeType};base64,${v.data}`;
	for (const x of Object.values(v)) {
		const p = pictureIn(x);
		if (p) return p;
	}
	return null;
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	// reflections and global light off unless E2E_CINEMATIC_FULL_LIGHT=1: slot Chromium (PC d3d11) cannot build them and turns Cinematic off with its plain reason (as cinematic-shadows); the installed-Chrome Cinematic pass runs with full light
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } }, storage: { debugCinematicSoftware: '1', autoQuality: 'false', ...(process.env.E2E_CINEMATIC_FULL_LIGHT ? {} : { cinematicView: JSON.stringify({ reflections: 'off', globalLight: 'off' }) }) } });
	const { page } = A;
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(page);
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, 60000);
	};
	const uuid = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		s.commandsHandler.sceneCommand('/create box');
		const o = read(s.selectedObject);
		o.position.set(0, 1, 0);
		o.material.color.set('#e01010');
		o.updateMatrixWorld(true);
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		cam.position.set(3, 3, 5);
		cam.lookAt(0, 1, 0);
		cam.updateMatrixWorld(true);
		return o.uuid;
	});
	/** spread = brightest minus darkest pixel, red = share of clearly red pixels @param {string} url */
	const facts = (url) =>
		page.evaluate(async (src) => {
			const i = new Image();
			i.src = src;
			await i.decode();
			const c = document.createElement('canvas');
			c.width = i.width;
			c.height = i.height;
			const x = c.getContext('2d');
			x.drawImage(i, 0, 0);
			const d = x.getImageData(0, 0, c.width, c.height).data;
			let [lo, hi, red, skyLo, skyHi] = [765, 0, 0, 765, 0];
			for (let k = 0; k < d.length; k += 4) {
				const s = d[k] + d[k + 1] + d[k + 2];
				lo = Math.min(lo, s);
				hi = Math.max(hi, s);
				if (k < d.length * 0.4) (skyLo = Math.min(skyLo, s)), (skyHi = Math.max(skyHi, s)); // the top of the picture, over the box
				if (d[k] > 60 && d[k] > 2 * d[k + 1] && d[k] > 2 * d[k + 2]) red++;
			}
			return { w: c.width, h: c.height, spread: hi - lo, top: skyHi - skyLo, red: red / (d.length / 4) };
		}, url);
	/** @param {string} tag @param {any} args @param {boolean} [red] */
	const shot = async (tag, args, red = true) => {
		const t0 = Date.now();
		const a = await call('screenshot', args);
		const url = pictureIn(a?.result);
		const said = JSON.stringify(a, (k, v) => (typeof v === 'string' && v.length > 300 ? v.slice(0, 20) + '...' : v));
		if (!url) return void h.check(false, `${tag}: a picture came (${String(said).slice(0, 300)})`);
		if (process.env.SHOTS) {
			fs.mkdirSync(process.env.SHOTS, { recursive: true });
			fs.writeFileSync(`${process.env.SHOTS}/${tag}.${/jpeg/.test(url.slice(0, 20)) ? 'jpg' : 'png'}`, Buffer.from(url.split(',')[1], 'base64'));
		}
		const f = await facts(url);
		console.log(`SHOT ${tag}: ${Date.now() - t0} ms ${JSON.stringify(f)} ${String(said).slice(0, 700)}`);
		h.check(f.spread > 40, `${tag}: not one flat colour (spread ${f.spread})`);
		if (red) h.check(f.red > 0.002, `${tag}: the red box is in it (${(f.red * 100).toFixed(2)} %)`);
		return { ...a.result, f };
	};
	const cinematic = async (on) => {
		await page.evaluate((v) => void window.__tp.test.v1.cinematicState.setCinematic(v), on);
		await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === (on ? 'on' : 'off'), `premise: Cinematic ${on ? 'on' : 'off'}`, 90000);
	};

	if (has('shots')) {
		console.log('\n=== 1. before ===');
		await shot('before-current', { view: 'current' });

		console.log('\n=== 2. Cinematic on ===');
		await cinematic(true);
		const size0 = await page.evaluate(() => { const c = document.getElementById('cinematic-canvas'); return [c.width, c.height]; });
		const clean = await shot('on-current', { view: 'current' });
		h.check(!!clean && clean.f.top < 25, `the editor grid is not in it (the top differs by ${clean?.f.top})`);
		await shot('on-iso', { view: 'iso' });
		await shot('on-focus', { view: 'focus', uuid });
		await shot('on-studio', { view: 'focus', uuid, shading: 'studio' });
		await shot('on-wire', { view: 'focus', uuid, shading: 'wireframe' }, false);
		await shot('on-post', { view: 'iso', postEffects: true });
		await shot('on-look', { look: true, uuid });

		console.log('\n=== 3. the person\'s view ===');
		const size1 = await page.evaluate(() => { const c = document.getElementById('cinematic-canvas'); return [c.width, c.height]; });
		h.check(size0.join() === size1.join(), `its canvas keeps its size (${size0} -> ${size1})`);
		const own = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic());
		h.check(!!own && (await facts(own)).red > 0.002, 'it still draws the box');

		console.log('\n=== 4. Cinematic off again ===');
		await cinematic(false);
		await shot('after-current', { view: 'current' });

		console.log('\n=== 4b. a sheet of one colour says so ===');
		await page.evaluate((u) => {
			const s = window.__tp.test.v1;
			const read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const [scene, o] = [read(s.globalScene), read(s.objectsGroup).getObjectByProperty('uuid', u)];
			const c = o.material.color.clone();
			window.__flat = [scene.background, c];
			scene.background = c.clone().setRGB(0, 0, 0);
			o.material.color.setRGB(0, 0, 0);
			o.material.roughness = 1;
			o.visible = true;
			scene.traverse((n) => n.isLight && ((n.__was = n.intensity), (n.intensity = 0)));
		}, uuid);
		const said = async (args) => JSON.stringify((await call('screenshot', args))?.result, (k, v) => (typeof v === 'string' && v.length > 600 ? '' : v));
		for (const [name, args] of Object.entries({ look: { look: { grey: false }, uuid }, strip: { strip: { frames: 2, seconds: 0.2 }, uuid } })) {
			const text = String(await said(args));
			h.check(/one colour although/.test(text), `${name}: the answer warns (${text.slice(0, 400)})`);
		}
		await page.evaluate((u) => {
			const s = window.__tp.test.v1;
			const read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const scene = read(s.globalScene);
			read(s.objectsGroup).getObjectByProperty('uuid', u).material.color.copy(window.__flat[1]);
			scene.background = window.__flat[0];
			scene.traverse((n) => n.isLight && (n.intensity = n.__was));
		}, uuid);
		h.check(!/one colour although/.test(String(await said({ look: { grey: false }, uuid }))), 'a look with colours does not');
	}

	/** two pictures: diff = share of pixels that differ clearly, mean = the mean difference; and a's shares of red and blue */
	const versus = (a, b) =>
		page.evaluate(async (urls) => {
			const [p, q] = await Promise.all(urls.map(async (src) => {
				const i = new Image();
				i.src = src;
				await i.decode();
				const c = document.createElement('canvas');
				[c.width, c.height] = [i.width, i.height];
				const x = c.getContext('2d');
				x.drawImage(i, 0, 0);
				return x.getImageData(0, 0, c.width, c.height).data;
			}));
			let [n, sum, red, blue] = [0, 0, 0, 0];
			for (let k = 0; k < p.length; k += 4) {
				const d = Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]);
				if (d > 36) n++;
				sum += d / 3;
				if (p[k] > p[k + 1] + 60 && p[k] > p[k + 2] + 60) red++;
				if (p[k + 2] > p[k] + 60 && p[k + 2] > p[k + 1] + 60) blue++;
			}
			const all = p.length / 4;
			return { diff: (n / all) * 100, mean: sum / all, red: (red / all) * 100, blue: (blue / all) * 100 };
		}, [a, b]);
	const pic = async (tag, args) => {
		const a = await call('screenshot', { width: 480, height: 360, ...args });
		const url = pictureIn(a?.result);
		if (!url) throw new Error(`${tag}: no picture (${JSON.stringify(a).slice(0, 300)})`);
		if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true }), fs.writeFileSync(`${process.env.SHOTS}/${tag}.${/jpeg/.test(url.slice(0, 20)) ? 'jpg' : 'png'}`, Buffer.from(url.split(',')[1], 'base64'));
		return { url, said: JSON.stringify(a.result, (k, v) => (typeof v === 'string' && v.length > 600 ? '' : v)) };
	};
	const at = (/** @type {number[]} */ pos, /** @type {number[]} */ look) =>
		page.evaluate(([p, l]) => {
			let cam;
			window.__tp.test.v1.globalCamera.subscribe((x) => (cam = x))();
			cam.position.set(...p);
			cam.lookAt(...l);
			cam.updateMatrixWorld(true);
		}, [pos, look]);
	const select = (/** @type {string[]} */ ids) => page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet(u), ids);
	const free = (/** @type {number[][]} */ [position, target]) => ({ camera: { position, target } });
	const n = (/** @type {number} */ x) => x.toFixed(2);
	const rest = (/** @type {number} */ ms) => new Promise((f) => setTimeout(f, ms));
	/** the part with the view off, then on, and no graphics error @param {(m: string) => Promise<void>} f */
	const bothWays = async (f) => {
		await f('view off');
		await cinematic(true);
		await f('view on');
		const errors = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
		h.check(errors.length === 0, `no graphics error (${JSON.stringify(errors).slice(0, 300)})`);
		await cinematic(false);
	};

	if (has('rig')) {
		console.log('\n=== 5a. weights and bones of a rigged model; through a camera object ===');
		const glb = await mixamoGlb(page);
		await page.evaluate(async (bytes) => window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(bytes)], 'rig.glb'), 'Rigged', undefined, [14, 0, 0]), glb);
		const ridNow = () => page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.children.find((c) => c.name === 'Rigged')?.uuid ?? null; });
		await h.eventually(ridNow, (u) => !!u, 'premise: a rigged model', 30000);
		const front = { view: 'focus', uuid: await ridNow(), from: 'front' };
		const made = await call('create_objects', { objects: [{ kind: 'camera', name: 'Eye', position: [0, 1.5, 4] }] });
		const eye = made?.result?.created?.[0]?.uuid ?? null;
		h.check(!!eye, 'premise: a camera object');
		await select([]);
		await bothWays(async (m) => {
			const t = m.replace(' ', '-');
			const plain = await pic(`${t}-rig`, front), weights = await pic(`${t}-weights`, { ...front, weights: 'LeftUpLeg' }), bones = await pic(`${t}-bones`, { ...front, bones: true }), after = await pic(`${t}-rig-again`, front);
			const p = await versus(plain.url, plain.url), w = await versus(weights.url, plain.url), b = await versus(bones.url, plain.url), back = await versus(after.url, plain.url);
			h.check(w.red > p.red + 0.5 && w.blue > p.blue + 0.5, `${m}: weights: red where the bone pulls (${n(w.red)} %), blue where it does not (${n(w.blue)} %; plain ${n(p.red)} / ${n(p.blue)})`);
			h.check(/red = all the way/.test(weights.said), `${m}: and the answer explains those colours`);
			h.check(b.diff > 0.5, `${m}: bones: the sticks are in it (${n(b.diff)} % differ)`);
			h.check(back.diff < 0.3, `${m}: the next picture is the plain one again (${n(back.diff)} %)`);
			const through = await pic(`${t}-camera`, { view: 'camera', uuid: eye });
			const c = await versus(through.url, through.url);
			h.check(c.red > 1, `${m}: through the camera object: the red box is in it (${n(c.red)} %)`);
		});
	}

	if (has('people')) {
		console.log('\n=== 5b. a selected object, another person ===');
		const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1000, height: 700 } } });
		await h.connect(B, A);
		await B.page.evaluate(() => { let cam; window.__tp.test.v1.globalCamera.subscribe((x) => (cam = x))(); cam.position.set(1.6, 1.2, 1); cam.lookAt(0, 1, 0); cam.updateMatrixWorld(true); });
		const PEER = free([[1, 3, 6], [0.8, 1, 0]]);
		await at([3, 3, 5], [0, 1, 0]);
		await select([]);
		await rest(2500); // the other person's place arrives
		await bothWays(async (m) => {
			const t = m.replace(' ', '-');
			const alone = await pic(`${t}-alone`, PEER), again = await pic(`${t}-again`, PEER), people = await pic(`${t}-people`, { ...PEER, avatars: true }), current = await pic(`${t}-current`, { view: 'current', avatars: false });
			await select([uuid]);
			await rest(800);
			const selected = await pic(`${t}-selected`, PEER), selectedCurrent = await pic(`${t}-selected-current`, { view: 'current', avatars: false });
			const gizmo = await page.evaluate(() => { let c; window.__tp.test.v1.TControls.subscribe((x) => (c = x))(); return !!c?.object; });
			await select([]);
			await rest(300);
			const calm = await versus(again.url, alone.url), there = await versus(people.url, alone.url), sel = await versus(selected.url, alone.url), selC = await versus(selectedCurrent.url, current.url);
			h.check(calm.diff < 0.3, `${m}: premise: the same picture twice is the same (${n(calm.diff)} %)`);
			h.check(there.diff > 0.5, `${m}: the other person is out by default: avatars: true changes it (${n(there.diff)} %)`);
			h.check(gizmo, `${m}: premise: the selected box has the gizmo`);
			h.check(sel.diff < 0.3 && selC.diff < 0.3, `${m}: a selected box brings no outline and no gizmo (${n(sel.diff)} %, current ${n(selC.diff)} %)`);
		});
	}

	if (has('water')) {
		console.log('\n=== 5c. under water and over it, wherever the person is ===');
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.waterActions.makeWater(s.addObjects.spawnAtPoint('/create Box 6 3 6', [-14, 1.5, 0]), 'tank');
		});
		await select([]);
		const UNDER = [[-12.2, 1.2, 1.5], [-15, 1, -1]], OVER = [[-8, 5, 7], [-14, 1, 0]];
		await bothWays(async (m) => {
			const t = m.replace(' ', '-');
			await at(OVER[0], OVER[1]);
			await rest(2500); // the water's programs
			const underA = await pic(`${t}-under-person-over`, free(UNDER)), overA = await pic(`${t}-over-person-over`, free(OVER));
			await at(UNDER[0], UNDER[1]);
			await rest(1000);
			const underU = await pic(`${t}-under-person-under`, free(UNDER)), overU = await pic(`${t}-over-person-under`, free(OVER));
			const under = await versus(underA.url, underU.url), over = await versus(overU.url, overA.url), apart = await versus(underU.url, overA.url);
			h.check(apart.mean > 12, `${m}: premise: under and over water are two pictures (mean difference ${n(apart.mean)})`);
			h.check(under.mean < 4, `${m}: a camera under water sees the same with the person over it (${n(under.mean)})`);
			h.check(over.mean < 4, `${m}: a camera over water sees the same with the person under it (${n(over.mean)})`);
			await at([3, 3, 5], [0, 1, 0]);
		});
	}

	if (has('light')) {
		console.log('\n=== 6. a light added right before the picture ===');
		await cinematic(true);
		const LAMP = free([[2, 3, 4], [0, 0.8, 0]]);
		for (let i = 0; i < 3; i++) {
			const before = await pic(`lamp-${i}-before`, LAMP);
			const add = await call('create_objects', { objects: [{ kind: 'light', light: 'point', name: 'lamp ' + i, position: [[1.2, 1.2, 1.2], [-1.2, 1.6, 1], [0.2, 2.4, 0.6]][i], intensity: 6 }] });
			const once = await pic(`lamp-${i}-once`, LAMP);
			await rest(4500);
			const later = await pic(`lamp-${i}-later`, LAMP);
			const [lamp, missing] = [(await versus(before.url, later.url)).diff, (await versus(once.url, later.url)).diff];
			h.check(!!add?.result && lamp > 2, `lamp ${i + 1}: premise: it changes the picture (${lamp.toFixed(1)} %)`);
			h.check(missing < lamp * 0.1, `lamp ${i + 1}: the picture taken at once has it (${missing.toFixed(1)} % differ from the later one)`);
		}
		console.log('\n=== 6b. a light deleted, undone, its shadow switched right before the picture ===');
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			const floor = s.addObjects.spawnAtPoint('/create Box 6 0.2 6', [0, 0.1, 0]);
			floor.name = 'floor';
		});
		await select([]);
		await cinematic(false);
		await bothWays(async (m) => {
			const t = m.replace(' ', '-');
			const lamp = await page.evaluate(() => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return g.children.find((o) => o.name === 'lamp 0')?.uuid;
			});
			const castNow = () => page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !!g.getObjectByProperty('uuid', u).castShadow; }, lamp);
			const CHANGES = {
				deleted: () => page.evaluate((u) => void window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), lamp),
				undone: () => page.evaluate(() => void window.__tp.test.v1.history.undo()),
				'shadow switched': async () => call('update_objects', { updates: [{ uuid: lamp, castShadow: !(await castNow()) }] })
			};
			for (const [name, change] of Object.entries(CHANGES)) {
				await rest(1500);
				const before = await pic(`${t}-${name}-before`, LAMP);
				await change();
				const once = await pic(`${t}-${name}-once`, LAMP);
				await rest(4500);
				const later = await pic(`${t}-${name}-later`, LAMP);
				const [changes, missing] = [(await versus(before.url, later.url)).diff, (await versus(once.url, later.url)).diff];
				h.check(changes > 0.5, `${m}: ${name}: premise: it changes the picture (${changes.toFixed(1)} %)`);
				h.check(missing < Math.max(0.3, changes * 0.1), `${m}: ${name}: the picture taken at once has it (${missing.toFixed(1)} % differ from the later one)`);
			}
		});
	}

	/** a new head with long hair in the scene, nothing selected */
	const newHead = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			const read = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			read(s.objectsGroup).getObjectByName('coloured-head')?.position.set(60, 5, 0);
			s.commandsHandler.sceneCommand('/create sphere');
			const o = read(s.selectedObject);
			o.name = 'coloured-head';
			o.position.set(12, 5, 0);
			o.material.color.set('#c99a78');
			o.updateMatrixWorld(true);
			s.hairActions.setObjectHair(o.uuid, { style: 'long', color: '#301808' });
			s.objectActions.applySelectionSet([]);
			return o.uuid;
		});
	/** of the places where `blue` has blue hair, how many in % are not the background in `url` (its top left corner) @param {string} url @param {string} blue */
	const covered = (url, blue) =>
		page.evaluate(async (urls) => {
			const [p, q] = await Promise.all(urls.map(async (src) => {
				const i = new Image();
				i.src = src;
				await i.decode();
				const c = document.createElement('canvas');
				[c.width, c.height] = [i.width, i.height];
				const x = c.getContext('2d');
				x.drawImage(i, 0, 0);
				return x.getImageData(0, 0, c.width, c.height).data;
			}));
			let [all, hair] = [0, 0];
			for (let k = 0; k < p.length; k += 4) {
				if (!(q[k + 2] > q[k] + 60 && q[k + 2] > q[k + 1] + 60)) continue;
				all++;
				if (Math.abs(p[k] - p[0]) + Math.abs(p[k + 1] - p[1]) + Math.abs(p[k + 2] - p[2]) > 30) hair++;
			}
			return all ? (hair / all) * 100 : 0;
		}, [url, blue]);
	const paint = (/** @type {string} */ u) => page.evaluate(async (id) => void (await window.__tp.test.v1.hairActions.hairColours()).colourHair(id, [{ region: 'all', colour: '#2050ff' }]), u);
	const noFrames = () => page.evaluate(() => ((window.__raf = window.requestAnimationFrame), (window.__held = []), (window.requestAnimationFrame = (f) => window.__held.push(f))));
	const framesAgain = () =>
		page.evaluate(() => {
			if (!window.__raf) return;
			window.requestAnimationFrame = window.__raf;
			for (const f of window.__held.splice(0)) window.__raf.call(window, f);
			delete window.__raf;
		});
	const HEAD = free([[12, 6, 5], [12, 5, 0]]);

	if (has('first')) {
		console.log('\n=== 8. a coloured head on a fresh page: its first picture ===');
		// (needs a page no head was drawn on yet: before part 7)
		const head = await newHead();
		await paint(head);
		await at([12, 6, 5], [12, 5, 0]);
		await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
		// the view has the graphics card from here on: the picture is its own, asked for while it is still starting
		await page.waitForSelector('#cinematic-canvas', { state: 'attached', timeout: 60000 });
		const once = await pic('first-once', HEAD);
		await cinematic(true);
		await rest(9000);
		const later = await pic('first-later', HEAD);
		const [o, l] = [await versus(once.url, later.url), await versus(later.url, later.url)];
		h.check(l.blue > 5, `premise: the head has blue hair (${n(l.blue)} %)`);
		h.check(o.blue > l.blue * 0.9, `first picture of a coloured head: hair and colours are in it (blue ${n(o.blue)} %, later ${n(l.blue)} %)`);

		// and one that is made while nobody looks at the tab: the view has drawn nothing with it at all
		await noFrames();
		await rest(200);
		await paint(await newHead());
		const unseen = await pic('first-hidden', HEAD);
		await framesAgain();
		await rest(3000);
		const seen = await pic('first-hidden-later', HEAD);
		const [u, s] = [await versus(unseen.url, seen.url), await versus(seen.url, seen.url)];
		h.check(s.blue > 5 && u.blue > s.blue * 0.9, `a coloured head made in a hidden tab: hair and colours are in its first picture (blue ${n(u.blue)} %, later ${n(s.blue)} %)`);
		const errors = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
		h.check(errors.length === 0, `no graphics error (${JSON.stringify(errors).slice(0, 300)})`);
	}

	if (has('colour')) {
		console.log('\n=== 7. first colour, screenshot straight after ===');
		for (const tab of ['visible', 'hidden']) {
			await cinematic(false);
			// a new head each time: its first colour is what asks for new programs
			const head = await newHead();
			await at([12, 6, 5], [12, 5, 0]);
			// the graphics process of a Mac answered a start after an off only at its own 5 s / 20 s marks, or never
			const asked = Date.now();
			await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
			const mode = () => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; });
			while (Date.now() - asked < 45000 && (await mode()) !== 'on') await rest(100);
			h.check((await mode()) === 'on' && Date.now() - asked < 10000, `${tab} tab: a start after an off is answered at once (${(await mode()) === 'on' ? 'on' : 'not on'} after ${Date.now() - asked} ms, at most 10000)`);
			await cinematic(true);
			await rest(3000);
			const pictures = () => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().pictures);
			// a tab nobody looks at has no frames: the view draws nothing there, so nothing has begun to make the programs
			if (tab === 'hidden') await noFrames();
			await rest(200);
			const drawn = await pictures();
			const before = await pic(`colour-${tab}-before`, HEAD);
			await paint(head);
			const once = await pic(`colour-${tab}-once`, HEAD);
			const idle = (await pictures()) - drawn;
			await framesAgain();
			await rest(3000);
			const later = await pic(`colour-${tab}-later`, HEAD);
			const [b, o, l] = [await versus(before.url, before.url), await versus(once.url, later.url), await versus(later.url, later.url)];
			const hair = await covered(before.url, later.url);
			h.check(hair > 90, `${tab} tab: the picture before the colour has the head's hair (${n(hair)} % of where it hangs)`);
			h.check(l.blue > b.blue + 1, `${tab} tab: premise: the colour changes the picture (blue ${n(b.blue)} % -> ${n(l.blue)} %)`);
			if (tab === 'hidden') h.check(idle === 0, `hidden tab: premise: the view itself draws nothing meanwhile (${idle})`);
			h.check(o.blue > l.blue * 0.9, `${tab} tab: first colour, screenshot straight after: it is in it (blue ${n(o.blue)} %, later ${n(l.blue)} %)`);
		}
		const errors = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
		h.check(errors.length === 0, `no graphics error (${JSON.stringify(errors).slice(0, 300)})`);
	}
	await h.finish(browser);
});
