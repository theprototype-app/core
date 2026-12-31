// COVERS AND CAMERA PICTURES, THE CINEMATIC VIEW OFF AND ON, on a real WebGPU adapter. The view gives the WebGL context away while it
// draws, and every picture the normal renderer made then was empty: saved, sent and shown without an error.
//   callers  every place that takes a picture of the scene, view off and view on: not one colour, the red box is in it; the person's
//            canvas keeps its size. Session, checkpoint, .tpscene, save slot, film shot, export, gallery, cloud, camera object, the
//            viewport menu, the chat's viewport picture, compare's picture of now
//   switch   saves started while the view is being switched on and off: every one is stored, and none has an empty picture
//   light    a cover (export, cloud, camera) taken the moment a light is added has it
//   clean    the export and the cloud cover show no editor (grid, helpers of the chosen object), as the other covers do
//   game     what a game draws beside its objects is in a cover: rain, batched sprites, a splat, cloth, a broken wall, a subdivided box
//   drafts   an object only this device has (a draft) is in no picture that leaves the device (scene file, cloud, export, gallery),
//            view off and on; the shared object beside it is. A checkpoint stays here and holds the draft: its picture shows it
//   marks    a note, a ping and a measure line are not in one
//   menu     Screenshot in the viewport menu: a view that really is black is a black picture, and no picture at all says so
//   APP_URL=https://localhost:7291/ e2e-slot ... -- env E2E_GPU=1 node tests/e2e/covers-cinematic.test.cjs   (SHOTS=<dir> keeps the
//   pictures; ROWS=callers,drafts,switch,light,clean,game,marks,menu = only those parts, GAME=rain,cloth = only those of `game`, each stands on its own: one browser each, side by side)
const h = require('./helpers.cjs');
const fs = require('fs');
const { unzipSync } = require('fflate');
const { splatFile, pick } = require('./splatFixtures.cjs');
/** which parts run @param {string} part */
const has = (part) => !process.env.ROWS || process.env.ROWS.split(',').includes(part);
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 }, acceptDownloads: true }, storage: { debugCinematicSoftware: '1', autoQuality: 'false' } });
	const { page } = A;
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(page);
	const rest = (ms) => page.waitForTimeout(ms);
	const eye = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		s.commandsHandler.sceneCommand('/create box');
		const o = read(s.selectedObject);
		o.position.set(0, 1, 0);
		o.material.color.set('#e01010');
		o.updateMatrixWorld(true);
		s.commandsHandler.sceneCommand('/create camera');
		const c = read(s.selectedObject);
		c.position.set(0, 1, 4);
		c.rotation.set(0, 0, 0);
		c.updateMatrixWorld(true);
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		cam.position.set(3, 3, 5);
		cam.lookAt(0, 1, 0);
		cam.updateMatrixWorld(true);
		return c.uuid;
	});
	/** @param {string} url @param {string} [other] how far apart two pictures are (share of pixels) */
	const facts = (url, other) =>
		page.evaluate(async ([src, second]) => {
			const pixels = async (u) => {
				const i = new Image();
				i.src = u;
				await i.decode();
				const c = document.createElement('canvas');
				[c.width, c.height] = [i.width, i.height];
				const x = c.getContext('2d');
				x.drawImage(i, 0, 0);
				return { w: i.width, h: i.height, d: x.getImageData(0, 0, i.width, i.height).data };
			};
			const { w, h, d } = await pixels(src);
			const e = second ? (await pixels(second)).d : null;
			let [lo, hi, red, green, diff] = [765, 0, 0, 0, 0];
			for (let k = 0; k < d.length; k += 4) {
				const s = d[k] + d[k + 1] + d[k + 2];
				lo = Math.min(lo, s);
				hi = Math.max(hi, s);
				if (d[k] > 60 && d[k] > 2 * d[k + 1] && d[k] > 2 * d[k + 2]) red++;
				if (d[k + 1] > 60 && d[k + 1] > 2 * d[k] && d[k + 1] > 2 * d[k + 2]) green++;
				if (e && Math.abs(d[k] - e[k]) + Math.abs(d[k + 1] - e[k + 1]) + Math.abs(d[k + 2] - e[k + 2]) > 24) diff++;
			}
			return { w, h, spread: hi - lo, red: (400 * red) / d.length, green: (400 * green) / d.length, diff: (400 * diff) / d.length };
		}, [url, other]);
	/** @param {string} tag @param {string | null | undefined} url */
	const keep = (tag, url) => {
		if (!process.env.SHOTS || !url) return;
		fs.mkdirSync(process.env.SHOTS, { recursive: true });
		fs.writeFileSync(`${process.env.SHOTS}/${tag.replace(/\W+/g, '-')}.${/^data:image\/(\w+)/.exec(url)?.[1] ?? 'bin'}`, Buffer.from(url.split(',')[1], 'base64'));
	};
	const cinematic = async (on) => {
		await page.evaluate((v) => void window.__tp.test.v1.cinematicState.setCinematic(v), on);
		await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === (on ? 'on' : 'off'), `premise: Cinematic ${on ? 'on' : 'off'}`, 90000);
		await rest(500);
	};
	const png = (buf) => 'data:image/png;base64,' + Buffer.from(buf).toString('base64');
	/** the file a click or a call downloads @param {() => Promise<any>} act */
	const download = async (act) => {
		const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), act()]);
		return fs.readFileSync(await d.path());
	};
	const fromCamera = () => download(() => page.evaluate((u) => void window.__tp.test.v1.cameraObjects.captureThroughCamera(u, 540), eye)).then(png);
	const fromCloud = () =>
		page.evaluate(async () => {
			const blob = await window.__tp.test.v1.cloudPlugin.makeCloudApi().captureThumbnail(480);
			return blob && new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
		});
	const fromExport = async () => {
		const b64 = await page.evaluate(async () => {
			const out = await window.__tp.test.v1.exportBuilder.buildExport({ preset: 'static', title: 'Cover', thumbnail: true, startFullscreen: false, showFps: false, quality: 'auto', vrButton: false, useCdnForPacks: false });
			return new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(out.blob); });
		});
		const file = unzipSync(Buffer.from(b64, 'base64'), { filter: (f) => f.name === 'thumbnail.png' })['thumbnail.png'];
		return file ? png(file) : null;
	};

	/** the menu's Screenshot, open and not pressed yet */
	const menuItem = async () => {
		await page.evaluate(() => window.__tp.test.v1.viewportMenu.set({ x: 200, y: 100, point: [0, 0, 0] }));
		await page.getByText('View', { exact: true }).last().hover();
		const item = page.getByText('Screenshot', { exact: true }).last();
		await item.waitFor({ timeout: 5000 });
		return item;
	};
	const fromMenu = async () => {
		const item = await menuItem();
		return png(await download(() => item.click()));
	};

	/** where a picture is taken: each answers a data URL, or null @type {Record<string, (tag: string) => Promise<string | null>>} */
	const CALLERS = {
		session: (tag) => page.evaluate(async (n) => (await window.__tp.test.v1.sessions.saveSession(n))?.thumbnail ?? null, tag),
		checkpoint: (tag) => page.evaluate(async (n) => (await window.__tp.test.v1.checkpoints.saveCheckpoint({ name: n, quiet: true }))?.thumbnail ?? null, tag),
		'scene file': () =>
			page.evaluate(async () => {
				const s = window.__tp.test.v1.sessions;
				const payload = s.buildSessionPayload('file');
				await s.exportSessionZip(payload, { assets: false, packs: false, flow: true });
				return payload.thumbnail ?? null;
			}),
		'save slot': async () => {
			await page.evaluate(async () => {
				for (const k of Object.keys(localStorage)) if (/:s1$/.test(k)) localStorage.removeItem(k);
				const s = window.__tp.test.v1;
				s.gameMenusKit.gameMenus.activeSlot.set(1);
				const res = await s.levelsCheckpoints.saveProgress();
				s.gameMenusKit.gameMenus.activeSlot.set(null);
				if (!res.ok) throw new Error('the slot was not written: ' + JSON.stringify(res));
			});
			const read = () => page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /:s1$/.test(x)); return k ? (JSON.parse(localStorage.getItem(k)).slot?.thumb ?? null) : null; });
			for (let i = 0; i < 40 && !(await read()); i++) await rest(100);
			return read();
		},
		'film shot': async () => {
			await page.evaluate((u) => window.__tp.test.v1.filmState.openFilm(u), eye);
			await page.locator('#film-record').click();
			await rest(1200);
			await page.locator('#film-record').click();
			await rest(600);
			if (await page.locator('#film-done').count()) await page.locator('#film-done').click();
			await page.locator('#film-shots').click();
			const img = page.locator('img.film-shot-thumb').last();
			await img.waitFor({ timeout: 10000 }).catch(() => {});
			const url = (await img.count()) ? await img.evaluate(async (i) => { const b = await (await fetch(i.src)).blob(); return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }) : null;
			await page.evaluate(() => window.__tp.test.v1.filmState.closeFilm());
			await rest(500);
			return url;
		},
		export: fromExport,
		gallery: async () => {
			await page.evaluate(() => window.__tp.test.v1.exportStores.openPublishExport('export'));
			await page.locator('#publish-export-tab-gallery').click();
			const img = page.locator('#gallery-thumb');
			await img.waitFor({ timeout: 10000 }).catch(() => {});
			const url = (await img.count()) ? await img.evaluate(async (i) => { const b = await (await fetch(i.src)).blob(); return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }) : null;
			await page.keyboard.press('Escape');
			await rest(300);
			return url;
		},
		cloud: fromCloud,
		'camera object': fromCamera,
		'viewport menu': fromMenu,
		'chat viewport': () => page.evaluate(async () => { const r = await window.__tp.test.v1.chatAttach.viewportPicture(); return r.data ? `data:${r.mimeType};base64,${r.data}` : null; }),
		'compare now': async () => {
			await page.evaluate(() => window.__tp.test.v1.checkpointsOpen.set(true));
			await page.locator('#checkpoint-compare').click();
			await page.locator('.cp-row input[type=checkbox], .cp-row [role=checkbox]').first().click({ timeout: 5000 }).catch(() => {});
			const img = page.locator('.cp-img-top');
			await img.waitFor({ timeout: 8000 }).catch(() => {});
			const url = (await img.count()) ? await img.getAttribute('src') : null;
			await page.evaluate(() => window.__tp.test.v1.checkpointsOpen.set(false));
			return url;
		}
	};

	if (has('callers')) {
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== every caller, ${mode} ===`);
			await cinematic(on);
			const size = () => page.evaluate(() => ['cinematic-canvas'].map((id) => { const c = document.getElementById(id); return c ? c.width + 'x' + c.height : ''; }).join());
			const before = await size();
			for (const [name, take] of Object.entries(CALLERS)) {
				// a changed scene, or a checkpoint has nothing to save
				await page.evaluate((n) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((x) => (g = x))(); g.children[0].userData.note = n; }, mode + name);
				const t0 = Date.now();
				/** @type {string | null} */ let url = null;
				let why = 'no picture';
				try {
					url = await take(`${mode} ${name}`);
				} catch (e) {
					why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
				}
				if (!url) {
					h.check(false, `${mode}: ${name}: a picture came (${why})`);
					continue;
				}
				keep(`${mode} ${name}`, url);
				const f = await facts(url);
				h.check(f.spread > 40 && f.red > 0.2, `${mode}: ${name}: the red box is in it (spread ${f.spread}, red ${f.red.toFixed(2)} %, ${f.w}x${f.h}, ${Date.now() - t0} ms)`);
			}
			h.check(before === (await size()), `${mode}: the person's canvas keeps its size (${before})`);
			if (on) {
				const d = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
				h.check(d.on && d.errors.length === 0, `view on: it still draws, no graphics error (${JSON.stringify(d.errors).slice(0, 300)})`);
			}
		}
		await cinematic(false);
	}

	if (has('drafts')) {
		// a green box on top of the red one, only on this device
		const draft = await page.evaluate(() => {
			const s = window.__tp.test.v1;
			const read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			s.commandsHandler.sceneCommand('/create box');
			const o = read(s.selectedObject);
			o.scale.setScalar(0.5);
			o.position.set(0, 2.5, 0);
			o.material.color.set('#10e010');
			o.updateMatrixWorld(true);
			s.objectPermissions.markLocalOnly(o);
			s.selectedObjects?.set?.([]);
			s.selectedObject?.set?.(null);
			return o.uuid;
		});
		const inZip = (buf) => JSON.parse(Buffer.from(unzipSync(buf, { filter: (f) => f.name === 'session.json' })['session.json']).toString('utf8'));
		/** pictures of something that leaves the device @type {Record<string, (tag: string) => Promise<string | null>>} */
		const LEAVES = {
			'scene in the project': (tag) =>
				page.evaluate(async (n) => {
					const s = window.__tp.test.v1, item = await s.levels.saveSceneAsLevel(n);
					const files = s.fflate.unzipSync(new Uint8Array(await (await s.explorer.itemBlob(item.id)).arrayBuffer()));
					const file = JSON.parse(new TextDecoder().decode(files['session.json']));
					if (JSON.stringify(file.objects).includes('"__localOnly"')) throw new Error('premise: the draft is in the file');
					return file.thumbnail ?? null;
				}, tag.replace(/\W+/g, '-')),
			'scene download': async () => inZip(await download(() => page.evaluate(() => void window.__tp.test.v1.fileHandler.saveTpScene()))).thumbnail ?? null,
			cloud: fromCloud,
			export: fromExport,
			gallery: CALLERS.gallery
		};
		const stays = { chat: CALLERS['chat viewport'], checkpoint: CALLERS.checkpoint };
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== drafts, ${mode} ===`);
			await cinematic(on);
			const touch = (n) => page.evaluate((x) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((v) => (g = v))(); g.children[0].userData.note = x; }, n);
			for (const [name, take] of Object.entries(stays)) {
				await touch(mode + name);
				const url = await take(`drafts ${mode} ${name}`).catch(() => null);
				keep(`drafts ${mode} ${name}`, url);
				const f = url ? await facts(url) : null;
				h.check(!!f && f.red > 0.2 && f.green > 0.05, `${mode}: ${name} (stays on this device): the draft and the shared box are in it (${f ? `red ${f.red.toFixed(2)} %, green ${f.green.toFixed(2)} %` : 'no picture'})`);
			}
			for (const [name, take] of Object.entries(LEAVES)) {
				await touch(mode + name);
				/** @type {string | null} */ let url = null;
				let why = 'no picture';
				try {
					url = await take(`drafts ${mode} ${name}`);
				} catch (e) {
					why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
				}
				keep(`drafts ${mode} ${name}`, url);
				const f = url ? await facts(url) : null;
				h.check(!!f && f.red > 0.2, `${mode}: ${name}: a picture with the shared box in it (${f ? `red ${f.red.toFixed(2)} %` : why})`);
				h.check(!!f && f.green < 0.01, `${mode}: ${name}: the draft is not in it (${f ? `green ${f.green.toFixed(2)} %` : why})`);
			}
			const back = await page.evaluate((u) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((v) => (g = v))(); return g.children.some((o) => o.uuid === u && o.userData.__localOnly); }, draft);
			h.check(back, `${mode}: the draft is still in the scene, still a draft`);
		}
		await cinematic(false);
		await page.evaluate((u) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((v) => (g = v))(); const o = g.children.find((x) => x.uuid === u); if (o) g.remove(o); s.objectsGroup.update((x) => x); }, draft);
		await page.keyboard.press('Escape');
	}

	if (has('switch')) {
		console.log('\n=== saves while the view is switched on and off ===');
		for (const on of [true, false, true, false]) {
			const saves = await page.evaluate(async (v) => {
				const s = window.__tp.test.v1;
				const mode = () => { let x; s.cinematicState.cinematicState.subscribe((y) => (x = y))(); return x.mode; };
				void s.cinematicState.setCinematic(v);
				const out = [];
				const end = performance.now() + 60000;
				for (let i = 0; performance.now() < end; i++) {
					const at = mode();
					const t0 = performance.now();
					const saved = await s.sessions.saveSession('switch ' + v + i).catch((e) => ({ error: String(e) }));
					const stored = saved?.id ? await s.sessions.getSession(saved.id) : null;
					out.push({ at, ms: Math.round(performance.now() - t0), stored: !!stored?.objects?.length, picture: stored?.thumbnail ?? null, error: saved?.error });
					if (at === (v ? 'on' : 'off') && i > 2) break;
					await new Promise((r) => setTimeout(r, 60));
				}
				return out;
			}, on);
			const empty = [];
			for (const s of saves) if (s.picture && (await facts(s.picture)).spread < 40) empty.push(s.at);
			const slow = Math.max(...saves.map((s) => s.ms));
			h.check(saves.every((s) => s.stored), `switching ${on ? 'on' : 'off'}: all ${saves.length} saves are stored (${[...new Set(saves.map((s) => s.at))].join(', ')}; ${saves.filter((s) => s.picture).length} with a picture)`);
			h.check(empty.length === 0, `switching ${on ? 'on' : 'off'}: none has an empty picture (${empty.join()})`);
			h.check(slow < 6000, `switching ${on ? 'on' : 'off'}: none waits long for its picture (${slow} ms at most)`);
			h.check(!!saves[saves.length - 1].picture, `switching ${on ? 'on' : 'off'}: the last one has its picture`);
			await cinematic(on);
		}
	}

	if (has('light')) {
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== a light added right before the picture, ${mode} ===`);
			await cinematic(on);
			for (const [name, take] of Object.entries({ 'camera object': fromCamera, cloud: fromCloud, export: fromExport })) {
				await rest(1500);
				const before = await take();
				const lamp = await page.evaluate(async () => {
					const s = window.__tp.test.v1;
					let g;
					s.objectsGroup.subscribe((x) => (g = x))();
					const had = new Set(g.children);
					s.commandsHandler.sceneCommand('/light point');
					let o;
					for (const end = performance.now() + 5000; !(o = g.children.find((x) => !had.has(x))); await new Promise((r) => setTimeout(r))) if (performance.now() > end) throw new Error('no light was made');
					const l = o.isLight ? o : o.getObjectByProperty('isLight', true);
					o.position.set(0.8, 1.6, 1.6);
					l.intensity = 40;
					l.color.set('#30ff30');
					o.updateMatrixWorld(true);
					s.selectedObjects?.set?.([]);
					s.selectedObject?.set?.(null);
					return { uuid: o.uuid, kind: l.type };
				});
				const once = await take();
				await rest(4500);
				const later = await take();
				keep(`${mode} light ${name} before`, before);
				keep(`${mode} light ${name} once`, once);
				keep(`${mode} light ${name} later`, later);
				if (!before || !once || !later) h.check(false, `${mode}: ${name}: three pictures came`);
				else {
					const [changes, missing] = [(await facts(before, later)).diff, (await facts(once, later)).diff];
					h.check(changes > 2, `${mode}: ${name}: premise: the ${lamp.kind} changes the picture (${changes.toFixed(1)} %)`);
					h.check(missing < changes * 0.1, `${mode}: ${name}: the cover taken at once has it (${missing.toFixed(1)} % differ from the later one)`);
				}
				await page.evaluate((u) => { const s = window.__tp.test.v1; s.selectedObjects?.set?.([]); return s.commandsHandler.deleteObject(u); }, lamp.uuid);
			}
		}
		await cinematic(false);
	}

	if (has('clean')) {
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== the editor is not in a cover, ${mode} ===`);
			await cinematic(on);
			/** the editor's own things in the view, or not @param {boolean} show */
			const editor = async (show) => {
				await page.evaluate(([v, u]) => {
					const s = window.__tp.test.v1;
					const read = (st) => { let x; st.subscribe((y) => (x = y))(); return x; };
					const o = v ? read(s.objectsGroup).getObjectByProperty('uuid', u) : null;
					s.selectedObjects?.set?.(o ? [u] : []);
					s.selectedObject?.set?.(o);
					read(s.globalScene).traverse((n) => { if (n.name === 'editor-grid' || n.name === 'cinematic-grid') n.visible = v; });
					read(s.globalCamera).layers[v ? 'enable' : 'disable'](30); // the helpers' layer: a camera's lines show themselves again
				}, [show, eye]);
				await rest(600);
			};
			for (const [name, take] of Object.entries({ export: fromExport, cloud: fromCloud })) {
				await editor(true);
				const seen = await fromMenu();
				const cover = await take();
				await editor(false);
				const bare = await fromMenu();
				const wanted = await take();
				await editor(true);
				keep(`${mode} clean ${name}`, cover);
				keep(`${mode} clean ${name} wanted`, wanted);
				keep(`${mode} clean ${name} screen`, seen);
				if (!cover || !wanted) {
					h.check(false, `${mode}: ${name}: two covers came`);
					continue;
				}
				const [screen, diff] = [(await facts(seen, bare)).diff, (await facts(cover, wanted)).diff];
				h.check(screen > 1, `${mode}: ${name}: premise: the editor is on the screen (${screen.toFixed(2)} %)`);
				h.check(diff < 0.1, `${mode}: ${name}: the cover is the scene without the editor (${diff.toFixed(2)} % differ)`);
			}
		}
		await cinematic(false);
	}

	if (has('game') || has('marks')) {
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			const read = (st) => { let x; st.subscribe((y) => (x = y))(); return x; };
			const all = () => read(s.objectsGroup).children;
			const wait = (ms) => new Promise((r) => setTimeout(r, ms));
			const until = async (f, what) => {
				for (const end = performance.now() + 40000; !(await f()); await wait(100)) if (performance.now() > end) throw new Error('not there: ' + what);
			};
			const none = () => { s.selectedObjects?.set?.([]); s.selectedObject?.set?.(null); };
			/** a new object at `at` @param {string} what @param {number[]} at */
			const make = async (what, at) => {
				const had = new Set(all());
				s.commandsHandler.sceneCommand('/create ' + what);
				await until(() => all().some((o) => !had.has(o)), what);
				const o = all().find((x) => !had.has(x));
				o.position.set(...at);
				o.updateMatrix();
				o.updateMatrixWorld(true);
				none();
				return o;
			};
			window.__cv = { s, read, all, wait, until, none, make };
		});
		// the box, the camera, the grid: away
		await page.evaluate(async () => {
			const { s, all, none } = window.__cv;
			for (const o of [...all()]) await s.commandsHandler.deleteObject(o.uuid);
			none();
			s.showGrid?.set?.(false);
		});
		await rest(500);
	}
	/** the menu's picture of the view and a cover of it */
	const both = async () => ({ screen: await fromMenu(), cover: await fromCloud() });

	if (has('game')) {
		/** each comes, and goes again with what it answers @type {Record<string, () => Promise<any>>} */
		const DRAWN = {
			rain: () =>
				page.evaluate(async () => {
					const { s, read, until, wait } = window.__cv;
					s.wetActions.setSceneRain({ level: 1, puddles: 0 }, 0);
					await until(() => read(s.globalScene).getObjectByName('rain-fall'), 'rain');
					await wait(2500);
				}),
			sprites: () =>
				page.evaluate(async () => {
					const { s, make, until, none, wait } = window.__cv;
					const c = document.createElement('canvas');
					c.width = c.height = 32;
					const g = c.getContext('2d');
					g.fillStyle = '#ff00ff';
					g.fillRect(0, 0, 32, 32);
					const file = await new Promise((r) => c.toBlob(r, 'image/png'));
					const made = [await make('Sprite', [-0.8, 1, 0]), await make('Sprite', [0.8, 1, 0])];
					await s.sprite2dActions.setSpriteImage(made.map((o) => o.uuid), file);
					none();
					await until(() => s.sprite2d.spriteBatchStats().members === 2, 'one batch of two sprites: ' + JSON.stringify(s.sprite2d.spriteBatchStats()));
					await wait(500);
				}),
			splat: async () => {
				await pick(page, 'shell.splat', splatFile(3000));
				await page.evaluate(async () => {
					const { read, s, all, until, none, wait } = window.__cv;
					await until(() => read(s.globalScene).getObjectByName('splat-visual')?.visible, 'the splat');
					const o = all().find((x) => x.userData?.splat);
					o.position.set(0, 0.5, 0);
					o.updateMatrixWorld(true);
					none();
					await wait(1000);
				});
			},
			cloth: () =>
				page.evaluate(async () => {
					const { s, make, until, wait } = window.__cv;
					await make('Cloth curtain', [0, 1.5, 0]);
					await until(async () => (await s.softProps.loadSoft()).softState().items.some((i) => i.drawn), 'the cloth, drawn by its own surface');
					await wait(2500); // it hangs still
				}),
			'a broken wall': () =>
				page.evaluate(async () => {
					const { s, read, make, until, wait } = window.__cv;
					const o = await make('Box', [0, 1, 0]);
					o.scale.set(3, 2, 0.2);
					o.userData.physics = { mode: 'static' };
					o.updateMatrix();
					const lib = await (await s.softProps.loadSoft()).loadBreaking();
					lib.setBreakable(o.uuid, { pattern: 'brick', pieces: 60, debris: 1, dust: 0, sound: 0 });
					window.__cv.none();
					await wait(1500); // the shape is known before the run
					if (!read(s.physics.simulating)) await s.physics.toggleSimulation();
					await until(() => lib.breakDebug(o.uuid)?.ready, 'cut ahead').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify([read(s.physics.simulating), lib.breakDebug(o.uuid)])); });
					lib.askBreak(o.uuid, 'place', [0, 1, 0], 0.4);
					await until(() => { const i = lib.breakDebug(o.uuid); return i.drawn && i.gone.length > 2 && i.flying === 0; }, 'the wall with its hole');
					await wait(500);
				}),
			'a subdivided box': () =>
				page.evaluate(async () => {
					const { s, read, make, until, wait } = window.__cv;
					const o = await make('Box 1 1 1', [0, 1, 0]);
					s.subdivProp.setSubdivision(o.uuid, { levels: 2 });
					await until(() => read(s.globalScene).getObjectByName('subdiv-surface'), 'the round surface');
					await wait(700);
				})
		};
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== what a game draws beside its objects is in a cover, ${mode} ===`);
			await cinematic(on);
			for (const [name, come] of Object.entries(DRAWN)) {
				if (on && name === 'splat') {
					console.log('  splat: the Cinematic view draws none (cinematicCore.js), so its cover has none');
					continue;
				}
				if (process.env.GAME && !process.env.GAME.split(',').includes(name)) continue;
				const bare = await both();
				try {
					await come();
				} catch (e) {
					h.check(false, `${mode}: ${name}: premise: it is made (${String(e?.message ?? e).split('\n')[0].slice(0, 200)})`);
				}
				const full = await both();
				await page.evaluate(async () => {
					const { s, read, all, none, wait } = window.__cv;
					if (read(s.physics.simulating)) {
						await s.physics.toggleSimulation();
						await wait(500);
					}
					s.wetActions.setSceneRain(null, 0);
					for (const o of [...all()]) await s.commandsHandler.deleteObject(o.uuid);
					none();
				});
				await rest(1200);
				for (const k of ['screen', 'cover']) keep(`${mode} game ${name} ${k}`, full[k]);
				if (![bare.screen, bare.cover, full.screen, full.cover].every(Boolean)) {
					h.check(false, `${mode}: ${name}: four pictures came`);
					continue;
				}
				const [screen, cover] = [(await facts(full.screen, bare.screen)).diff, (await facts(full.cover, bare.cover)).diff];
				h.check(screen > 0.5, `${mode}: ${name}: premise: it is on the screen (${screen.toFixed(2)} %)`);
				h.check(screen > 0.5 && cover > screen * 0.6, `${mode}: ${name}: it is in the cover (${cover.toFixed(2)} % of the picture)`);
			}
		}
		await cinematic(false);
	}

	if (has('marks')) {
		const ground = await page.evaluate(async () => (await window.__cv.make('Box 3 0.2 3', [0, 0.5, 0])).uuid);
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== notes, pings and measure lines are not in a cover, ${mode} ===`);
			await cinematic(on);
			const MARKS = {
				'a note': () =>
					page.evaluate((u) => {
						const { s, read } = window.__cv;
						const a = s.annotationsHandler;
						a.addAnnotation(u, [0, 0.7, 0.5]);
						const draft = read(a.activeAnnotation)?.draft;
						// its drawing: the number of a note is no part of the 3D picture on a computer
						if (draft) a.setAnnotation({ ...draft, text: 'not for the public', marks: [{ kind: 'arrow', points: [[-1, 0.2, 0.5], [1, 0.2, 0.5]] }] });
						a.activeAnnotation.set(null);
						return read(a.annotations).length;
					}, ground),
				'a ping': () => page.evaluate(() => { const { s, read } = window.__cv; s.ping.sendPing([0.3, 0.6, 0.3]); return read(s.ping.pings).length; }),
				'a measure line': () => page.evaluate(() => { const { s, none } = window.__cv; s.measureItems.createMeasurement([[-1.2, 0.9, 1], [1.2, 0.9, 1]]); none(); return s.measureItems.measurementItems().length; })
			};
			const bare = await both();
			for (const [name, come] of Object.entries(MARKS)) {
				const n = await come();
				h.check(n > 0, `${mode}: ${name}: premise: it is made (${n})`);
				await rest(name === 'a ping' ? 250 : 800);
				const cover = await fromCloud(); // the cover first: a ping goes by itself
				const screen = await fromMenu();
				keep(`${mode} marks ${name} screen`, screen);
				keep(`${mode} marks ${name} cover`, cover);
				await page.evaluate(async () => {
					const { s, none } = window.__cv;
					s.annotationsHandler.annotations.set([]);
					s.ping.pings.set([]);
					for (const o of s.measureItems.measurementItems()) await s.commandsHandler.deleteObject(o.uuid);
					none();
				});
				await rest(600);
				if (!cover || !screen || !bare.cover || !bare.screen) {
					h.check(false, `${mode}: ${name}: the pictures came`);
					continue;
				}
				const [seen, left] = [(await facts(screen, bare.screen)).diff, (await facts(cover, bare.cover)).diff];
				h.check(seen > 0.05, `${mode}: ${name}: premise: it is on the screen (${seen.toFixed(2)} %)`);
				h.check(left < 0.02, `${mode}: ${name}: it is not in the cover (${left.toFixed(2)} %)`);
			}
		}
		await cinematic(false);
	}

	if (has('menu')) {
		for (const on of [false, true]) {
			const mode = on ? 'view on' : 'view off';
			console.log(`\n=== Screenshot in the viewport menu, ${mode} ===`);
			await cinematic(on);
			const item = await menuItem();
			// the picture is refused, as in a headset
			await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); Object.defineProperty(r.xr, 'isPresenting', { value: true, writable: true, configurable: true }); });
			await item.click();
			await h.eventually(() => page.evaluate(() => document.body.innerText.includes('No screenshot')), (v) => v, `${mode}: no picture says so`, 5000);
			await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); r.xr.isPresenting = false; });
			await rest(300);
			if (on) continue; // the frame of the Cinematic view was handed out as it is before too
			// nothing is drawn, on black
			const put = await page.evaluateHandle(() => {
				const read = (st) => { let x; st.subscribe((y) => (x = y))(); return x; };
				const s = window.__tp.test.v1;
				const [scene, cam, r] = [read(s.globalScene), read(s.globalCamera), read(s.globalRenderer)];
				const was = { background: scene.background, mask: cam.layers.mask, alpha: r.getClearAlpha() };
				scene.background = null;
				cam.layers.mask = 0;
				r.setClearColor(0x000000, 1);
				return { was, scene, cam, r };
			});
			let url = null;
			try {
				url = await fromMenu();
			} catch (e) {
				console.log('no download:', String(e?.message ?? e).split('\n')[0]);
			}
			keep(`${mode} menu black`, url);
			const f = url ? await facts(url) : null;
			h.check(!!f && f.spread < 5, `${mode}: a view that is black gives a black picture (${JSON.stringify(f)})`);
			await page.evaluate((p) => { p.scene.background = p.was.background; p.cam.layers.mask = p.was.mask; p.r.setClearColor(0x000000, p.was.alpha); }, put);
		}
		await cinematic(false);
	}

	{
		console.log('\n=== the automatic checkpoint: in a quiet moment, a small picture ===');
		await cinematic(true);
		const rowsNow = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.checkpoints.checkpoints.subscribe((v) => r(v.map((x) => ({ id: x.id, auto: !!x.auto, picture: x.thumbnail ?? null }))))()));
		const auto = () =>
			page.evaluate(() => {
				const c = window.__tp.test.v1.checkpoints.checkpointsDebug;
				window.__tp.test.v1.commandsHandler.sceneCommand('/create box'); // a changed scene: an automatic row is owed
				window.__tp.test.v1.objectActions.deselectObject();
				c.resetAutoClock(0);
				window.__autoDone = 0;
				const t0 = performance.now();
				void c.maybeAuto().then(() => (window.__autoDone = performance.now() - t0));
			});
		const done = () => page.evaluate(() => window.__autoDone || 0);
		const quiet = () => page.evaluate(() => window.__tp.test.v1.checkpoints.checkpointsDebug.quiet());
		// in Cinematic the first canvas is hidden (the view draws on its own): the middle of the page is the view
		const size = page.viewportSize() ?? { width: 1280, height: 720 };
		const box = { x: 0, y: 0, width: size.width, height: size.height };
		// 1. the person holds a button in the view (an orbit): nothing is cut
		const had = (await rowsNow()).length;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down({ button: 'right' });
		await auto();
		await rest(1500);
		const during = (await rowsNow()).length;
		const early = await done();
		await page.mouse.up({ button: 'right' });
		await h.eventually(done, (ms) => ms > 0, 'the automatic checkpoint ends after the button is up', 20000);
		const after = await rowsNow();
		const q1 = await quiet();
		h.check(during === had && !early, `a held button: no automatic row is cut meanwhile (${had} -> ${during}, done ${early})`);
		h.check(after.length === had + 1 && q1.found >= 1 && q1.waitedMs >= 1500 + 350, `it is cut once the hands are still for 0.4 s (${had} -> ${after.length}, ${JSON.stringify(q1)}, ${Math.round(await done())} ms)`);
		const pic = after.find((r) => r.auto)?.picture ?? after[0]?.picture;
		keep('auto small', pic);
		const f = pic ? await facts(pic) : null;
		h.check(!!f && f.spread >= 40, `its small picture holds the scene (${JSON.stringify(f)})`);
		// 2. hands still from the start: no wait worth the name
		await rest(600);
		await auto();
		await h.eventually(done, (ms) => ms > 0, 'the next automatic checkpoint ends', 20000);
		const q2 = await quiet();
		h.check(q2.found === q1.found + 1 && q2.gaveUp === q1.gaveUp && q2.waitedMs < 450, `hands still: it does not wait (${JSON.stringify(q2)})`);
		// 3. a button held for longer than the wait: the row is cut anyway, after about 4 s
		await page.mouse.down({ button: 'right' });
		await auto();
		await h.eventually(done, (ms) => ms > 0, 'the automatic checkpoint ends while the button is held', 20000);
		const q3 = await quiet();
		const held = await done();
		await page.mouse.up({ button: 'right' });
		h.check(q3.gaveUp === q2.gaveUp + 1 && held >= 3900 && held < 9000 && (await rowsNow()).length === after.length + 2, `held for good: cut anyway after the 4 s wait (${Math.round(held)} ms, ${JSON.stringify(q3)})`);
		await cinematic(false);
	}
	await h.finish(browser);
});
