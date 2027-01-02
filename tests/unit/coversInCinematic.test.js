// @ts-nocheck: a hand-made canvas and renderer stand in for the browser's
// Covers and camera pictures (2.10.1): while the Cinematic view is on the normal renderer has no graphics context, and every
// picture it drew was empty. And a cover taken in the moment a light is being prepared was a picture without that light.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import * as THREE from 'three';

vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const cine = vi.hoisted(() => ({ shots: [], answer: null }));
vi.mock('../../src/lib/cinematic/cinematicView.js', () => ({
	viewShot: async (o) => {
		cine.shots.push(o);
		return cine.answer(o);
	},
	viewFrame: async () => null
}));
const light = vi.hoisted(() => ({ settled: null, asked: 0 }));
vi.mock('../../src/lib/render/lightArrival.js', () => ({
	lightsSettled: () => (light.asked++, light.settled ?? Promise.resolve())
}));

const EMPTY = [0, 0, 0, 0];
const RED = [200, 10, 10, 255];
const BLUE = [10, 10, 200, 255];
/** a canvas of one colour: what is drawn on it gives it that colour */
function fakeCanvas(colour = EMPTY) {
	const c = { width: 300, height: 150, colour, click() {}, style: {} };
	c.getContext = () => ({
		drawImage: (src) => (c.colour = src.colour),
		getImageData: (_x, _y, w, h) => ({ data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => c.colour[i % 4]) }),
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		putImageData: (image) => (c.colour = [...image.data.slice(0, 4)])
	});
	c.toDataURL = (type) => 'data:' + type + ';base64,' + btoa(c.colour.join());
	c.toBlob = (done, type) => done(new Blob([c.colour.join()], { type }));
	return c;
}
const urlOf = (type, colour) => 'data:' + type + ';base64,' + btoa(colour.join());

let store, view, slots, cam, renderer, scene, group, disk;
let released = false;
beforeAll(async () => {
	globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
	globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
	globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
	disk = new Map();
	globalThis.localStorage = { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => void disk.set(k, v), removeItem: (k) => void disk.delete(k), key: (i) => [...disk.keys()][i] ?? null, get length() { return disk.size; } };
	store = await import('../../src/stores/sceneStore');
	view = await import('../../src/lib/render/view.js');
	slots = await import('../../src/lib/saveSlots.js');
	// before there is a document: what loads with these reads the page's styles when there is one
	for (const m of ['sessionFormat', 'cameraObjects', 'film/filmThumb', 'export/gallerySubmit', 'render/cover', 'agent/screenshot', 'cloudPlugin']) await import('../../src/lib/' + m + '.js');
	URL.createObjectURL ??= () => 'blob:x';
}, 120000);
afterAll(() => delete globalThis.localStorage);
beforeEach(() => {
	globalThis.document = { createElement: () => fakeCanvas(), body: { appendChild() {} } };
	cine.shots = [];
	cine.answer = async () => ({ canvas: fakeCanvas(RED), notShown: '' });
	light.settled = null;
	light.asked = 0;
	scene = new THREE.Scene();
	group = new THREE.Group();
	group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
	scene.add(group);
	cam = new THREE.PerspectiveCamera(50, 2);
	cam.position.set(1, 2, 3);
	released = false;
	const dom = fakeCanvas(EMPTY);
	Object.assign(dom, { width: 1200, height: 600 });
	renderer = {
		domElement: dom,
		draws: 0,
		autoClear: true,
		xr: { enabled: false, isPresenting: false },
		getRenderTarget: () => null,
		setRenderTarget() {},
		clear() {},
		// a context that was given away draws nothing and says nothing
		render() {
			this.draws++;
			dom.colour = released ? EMPTY : BLUE;
		},
		readRenderTargetPixels(_t, _x, _y, _w, _h, out) {
			for (let i = 0; i < out.length; i++) out[i] = (released ? EMPTY : BLUE)[i % 4];
		}
	};
	store.globalScene.set(scene);
	store.objectsGroup.set(group);
	store.globalCamera.set(cam);
	store.globalRenderer.set(renderer);
});
afterEach(() => {
	view.setMainReleased(false);
	for (const s of [store.globalScene, store.objectsGroup, store.globalCamera, store.globalRenderer]) s.set(null);
	delete globalThis.document;
	vi.useRealTimers();
});
const cinematic = () => {
	released = true;
	view.setMainReleased(true);
};
const cover = () => import('../../src/lib/render/cover.js');
const later = (ms) => new Promise((r) => setTimeout(r, ms));

describe('while the Cinematic view is on', () => {
	it('the thumb of a film shot is its picture, from the shot’s camera', async () => {
		cinematic();
		const { captureThumb } = await import('../../src/lib/film/filmThumb.js');
		const blob = await captureThumb(cam, 2);
		expect(await blob?.text()).toBe(RED.join());
		expect(cine.shots[0].camera.position.toArray()).toEqual([1, 2, 3]);
		expect(cine.shots[0].camera).not.toBe(cam); // the person goes on moving theirs
	});

	it('the gallery picture is its picture', async () => {
		cinematic();
		const { captureGalleryThumb } = await import('../../src/lib/export/gallerySubmit.js');
		expect(await (await captureGalleryThumb())?.blob.text()).toBe(RED.join());
	});

	it('a scene thumbnail made at once is none, never an empty one', async () => {
		cinematic();
		const { viewportThumbnail } = await import('../../src/lib/sessionFormat.js');
		expect(viewportThumbnail()).toBe(null);
		expect(renderer.draws).toBe(0);
	});

	it('a save slot is written at once and gets its picture after', async () => {
		cinematic();
		let give;
		cine.answer = () => new Promise((r) => (give = () => r({ canvas: fakeCanvas(RED), notShown: '' })));
		const key = slots.slotKey(1);
		expect(await slots.writeSlot(1, { record: { v: 1, level: 'a', at: 1, kept: {} } })).toEqual({ ok: true });
		expect(JSON.parse(disk.get(key)).slot.thumb).toBeUndefined();
		await vi.waitFor(() => expect(give).toBeTruthy());
		give();
		await vi.waitFor(() => expect(JSON.parse(disk.get(key)).slot.thumb).toBe(urlOf('image/jpeg', RED)));
	});

	it('a save slot keeps its old picture when none comes, and a late one never undoes a newer save', async () => {
		cinematic();
		const key = slots.slotKey(2);
		const record = (at) => ({ v: 1, level: 'a', at, kept: {} });
		await slots.writeSlot(2, { record: record(1), thumb: 'data:image/jpeg;base64,b2xk' });
		cine.answer = async () => ({ canvas: fakeCanvas(EMPTY), notShown: '' });
		await slots.writeSlot(2, { record: record(2) });
		await later(20);
		expect(JSON.parse(disk.get(key)).slot.thumb).toBe('data:image/jpeg;base64,b2xk');
		let give;
		cine.answer = () => new Promise((r) => (give = () => r({ canvas: fakeCanvas(RED), notShown: '' })));
		await slots.writeSlot(2, { record: record(3) });
		await vi.waitFor(() => expect(give).toBeTruthy());
		await slots.writeSlot(2, { record: record(4), thumb: '' });
		give();
		await later(20);
		expect(JSON.parse(disk.get(key))).toMatchObject({ at: 4 });
	});

	it('a save slot never gets the picture of another level, nor one it no longer needs', async () => {
		const key = slots.slotKey(3);
		const record = (at) => ({ v: 1, level: 'a', at, kept: {} });
		const saved = group.children[0];
		/** the view draws when `go` is called: null = it was told not to */
		const start = async (at) => {
			cinematic();
			let go;
			const drawn = new Promise((done) => {
				cine.answer = (o) =>
					new Promise((r, no) => {
						go = () => {
							try {
								o.hide()();
								done(true);
								r({ canvas: fakeCanvas(RED), notShown: '' });
							} catch (e) {
								done(false);
								no(e);
							}
						};
					});
			});
			await slots.writeSlot(3, { record: record(at) });
			await vi.waitFor(() => expect(go).toBeTruthy());
			return { go, drawn };
		};
		// another level is open when it is drawn
		const a = await start(1);
		group.clear();
		group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
		a.go();
		expect(await a.drawn).toBe(false);
		await later(20);
		expect(JSON.parse(disk.get(key))).toMatchObject({ at: 1 });
		expect(JSON.parse(disk.get(key)).slot.thumb).toBeUndefined();
		// the slot was written again: nothing is drawn for the old one
		const b = await start(2);
		await slots.writeSlot(3, { record: record(3), thumb: '' });
		b.go();
		expect(await b.drawn).toBe(false);
		// the same level, something added: it comes
		const c = await start(4);
		group.add(saved);
		c.go();
		expect(await c.drawn).toBe(true);
		await vi.waitFor(() => expect(JSON.parse(disk.get(key)).slot.thumb).toBe(urlOf('image/jpeg', RED)));
	});

	it('a save gets its picture before it is written, but does not wait for one for long, nor fail on it', async () => {
		cinematic();
		const { buildSessionPayload, addPicture } = await import('../../src/lib/sessionFormat.js');
		const save = buildSessionPayload('a');
		expect(save.thumbnail ?? null).toBe(null);
		await addPicture(save);
		expect(save.thumbnail).toBe(urlOf('image/webp', RED));

		const none = buildSessionPayload('no picture', { thumbnail: false });
		await addPicture(none);
		expect(none.thumbnail ?? null).toBe(null);

		cine.answer = async () => {
			throw new Error('switched');
		};
		const broken = buildSessionPayload('b');
		await addPicture(broken);
		expect(broken.thumbnail ?? null).toBe(null);

		cine.answer = () => new Promise(() => {});
		const slow = buildSessionPayload('c');
		const t0 = performance.now();
		await addPicture(slow);
		expect(slow.thumbnail ?? null).toBe(null);
		expect(performance.now() - t0).toBeLessThan(2000);
	});

	it('the view goes off and another scene is opened while a save waits: the normal renderer does not draw that one', async () => {
		cinematic();
		const { buildSessionPayload, addPicture } = await import('../../src/lib/sessionFormat.js');
		const save = buildSessionPayload('a');
		cine.answer = async () => {
			released = false;
			view.setMainReleased(false);
			group.clear();
			group.add(new THREE.Mesh());
			return null;
		};
		await addPicture(save);
		expect(save.thumbnail ?? null).toBe(null);
		expect(renderer.draws).toBe(0);
	});

	it('a save never gets the picture of the scene that came after it', async () => {
		cinematic();
		const { buildSessionPayload, addPicture } = await import('../../src/lib/sessionFormat.js');
		const save = buildSessionPayload('a');
		cine.answer = async (o) => {
			group.clear();
			group.add(new THREE.Mesh());
			o.hide()();
			return { canvas: fakeCanvas(RED), notShown: '' };
		};
		await addPicture(save);
		expect(save.thumbnail ?? null).toBe(null);
	});

	it('the view goes off while the picture waits: the normal renderer draws it', async () => {
		cinematic();
		cine.answer = async () => {
			released = false;
			view.setMainReleased(false);
			return null;
		};
		const { viewPicture } = await cover();
		expect((await viewPicture({ maxW: 256 }))?.colour).toEqual(BLUE);
	});
});

describe('with the view off', () => {
	it('is drawn by the normal renderer, at the size asked', async () => {
		const { viewPicture } = await cover();
		const c = await viewPicture({ maxW: 300 });
		expect([c.width, c.height, c.colour]).toEqual([300, 150, BLUE]);
		const cut = await viewPicture({ width: 630, height: 500 });
		expect([cut.width, cut.height]).toEqual([630, 500]);
		expect(cine.shots.length).toBe(0);
	});

	it('an empty picture (the browser took the context) is no picture', async () => {
		released = true;
		const { viewPicture } = await cover();
		expect(await viewPicture({ maxW: 256 })).toBe(null);
	});
});

describe('the screenshot of the viewport menu', () => {
	const BLACK = [0, 0, 0, 255];
	it('a view that really is black is a black picture', async () => {
		renderer.render = () => (renderer.domElement.colour = BLACK);
		const { viewPicture } = await cover();
		expect((await viewPicture({ asSeen: true }))?.colour).toEqual(BLACK);
		expect(await viewPicture({ maxW: 256 })).toBe(null); // a cover still takes none
	});
	it('so it is with the Cinematic view on', async () => {
		cinematic();
		cine.answer = async () => ({ canvas: fakeCanvas(BLACK), notShown: '' });
		const { viewPicture } = await cover();
		expect((await viewPicture({ asSeen: true }))?.colour).toEqual(BLACK);
	});
	it('a graphics context the browser took is no picture', async () => {
		released = true;
		renderer.getContext = () => ({ isContextLost: () => true });
		const { viewPicture } = await cover();
		expect(await viewPicture({ asSeen: true })).toBe(null);
	});
});

describe('the export and the cloud cover', () => {
	/** what was visible while the picture was drawn */
	const drawn = () => {
		const seen = [];
		const grid = Object.assign(new THREE.Object3D(), { name: 'editor-grid' });
		const helper = Object.assign(new THREE.Object3D(), { name: 'some-editor-helper' });
		scene.add(grid, helper);
		const draw = renderer.render.bind(renderer);
		renderer.render = (...a) => {
			seen.push([grid.visible, helper.visible, group.visible]);
			draw(...a);
		};
		return { seen, now: () => [grid.visible, helper.visible, group.visible] };
	};
	it('cloud: without the editor, which is back right after', async () => {
		const { makeCloudApi } = await import('../../src/lib/cloudPlugin.js');
		const { seen, now } = drawn();
		expect(await (await makeCloudApi().captureThumbnail(480))?.text()).toBe(BLUE.join());
		expect(seen).toEqual([[false, false, true]]);
		expect(now()).toEqual([true, true, true]);
	});
	it('the same way for the export', async () => {
		const { viewPicture } = await cover();
		const { seen, now } = drawn();
		expect((await viewPicture({ width: 630, height: 500, lights: true, clean: true }))?.colour).toEqual(BLUE);
		expect(seen).toEqual([[false, false, true]]);
		expect(now()).toEqual([true, true, true]);
		const { readFileSync } = await import('node:fs');
		expect(readFileSync(new URL('../../src/lib/export/exportBuilder.js', import.meta.url), 'utf8')).toMatch(/viewPicture\(\{[^}]*clean: true/);
	});
});

describe('a cover right after a light was added', () => {
	const held = async (take) => {
		let letIn;
		light.settled = new Promise((r) => (letIn = r));
		const end = take();
		await later(30);
		const before = renderer.draws;
		letIn();
		await end;
		return [before, renderer.draws];
	};
	it('gallery: waits for it', async () => {
		const { captureGalleryThumb } = await import('../../src/lib/export/gallerySubmit.js');
		expect(await held(captureGalleryThumb)).toEqual([0, 1]);
	});
	it('export and cloud (the shared helper): wait for it', async () => {
		const { viewPicture } = await cover();
		expect(await held(() => viewPicture({ width: 630, height: 500, lights: true }))).toEqual([0, 1]);
	});
	it('a camera’s picture: waits for it', async () => {
		const { captureThroughCamera } = await import('../../src/lib/cameraObjects.js');
		const object = new THREE.Object3D();
		object.userData.camera = { kind: 'perspective', fov: 50, aspect: '16:9' };
		group.add(object);
		expect(await held(() => captureThroughCamera(object.uuid, 90))).toEqual([0, 1]);
	});
});

describe('an object only this device has (a draft)', () => {
	let draft, shared;
	/** which of the two were in the scene while each picture was drawn */
	const watch = () => {
		const seen = [];
		const note = () => seen.push([group.children.includes(shared), group.children.includes(draft)]);
		cine.answer = async (o) => {
			await later(5); // the picture is drawn later, when a lifted draft is long back
			const restore = o.hide();
			note();
			restore();
			return { canvas: fakeCanvas(RED), notShown: '' };
		};
		const draw = renderer.render.bind(renderer);
		renderer.render = (...a) => (note(), draw(...a));
		return seen;
	};
	beforeEach(async () => {
		shared = group.children[0];
		draft = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		group.add(draft);
		(await import('../../src/lib/objectPermissions.js')).markLocalOnly(draft);
	});
	const file = async (shape) => {
		const { withoutLocalObjects } = await import('../../src/lib/objectPermissions.js');
		const { buildSessionPayload } = await import('../../src/lib/sessionFormat.js');
		return withoutLocalObjects(() => shape(buildSessionPayload('file'))).result;
	};

	it('a file saved with the view on has a picture, and the draft is not in it: the save was copied on its way', async () => {
		cinematic();
		const seen = watch();
		const { addPicture } = await import('../../src/lib/sessionFormat.js');
		let built;
		// what the author has chosen names the draft: the file gets a copy without that
		const save = await file((p) => ((built = p), Object.assign(p, { workspace: { selection: [draft.uuid] } })));
		expect(save).not.toBe(built);
		expect(save.workspace.selection).toEqual([]);
		await addPicture(save);
		expect(save.thumbnail).toBe(urlOf('image/webp', RED));
		expect(seen).toEqual([[true, false]]);
		expect(group.children).toEqual([shared, draft]); // back in its place
	});

	it('the same when the save went on as it was built', async () => {
		cinematic();
		const seen = watch();
		const { addPicture } = await import('../../src/lib/sessionFormat.js');
		let built;
		const save = await file((p) => ((built = p), delete p.workspace, p));
		expect(save).toBe(built);
		await addPicture(save);
		expect(save.thumbnail).toBe(urlOf('image/webp', RED));
		expect(seen).toEqual([[true, false]]);
		expect(group.children).toEqual([shared, draft]);
	});

	it('a file of a scene with nothing but drafts has no picture', async () => {
		cinematic();
		const seen = watch();
		group.remove(shared);
		const { addPicture } = await import('../../src/lib/sessionFormat.js');
		const save = await file((p) => p);
		await addPicture(save);
		expect(save.thumbnail ?? null).toBe(null);
		expect(seen).toEqual([]);
	});

	it('a save that stays on this device holds the draft, and so does its picture', async () => {
		cinematic();
		const seen = watch();
		const { buildSessionPayload, addPicture } = await import('../../src/lib/sessionFormat.js');
		const save = buildSessionPayload('checkpoint');
		await addPicture(save);
		expect(save.thumbnail).toBe(urlOf('image/webp', RED));
		expect(seen).toEqual([[true, true]]);
	});

	for (const on of [false, true]) {
		const mode = on ? 'view on' : 'view off';
		it(`the cloud, export and gallery pictures leave the device: without the draft (${mode})`, async () => {
			if (on) cinematic();
			const seen = watch();
			const { makeCloudApi } = await import('../../src/lib/cloudPlugin.js');
			const { captureGalleryThumb } = await import('../../src/lib/export/gallerySubmit.js');
			const { viewPicture } = await cover();
			expect(await makeCloudApi().captureThumbnail(480)).toBeTruthy();
			expect(await captureGalleryThumb()).toBeTruthy();
			expect(await viewPicture({ width: 630, height: 500, lights: true, clean: true, local: false })).toBeTruthy();
			expect(seen).toEqual([[true, false], [true, false], [true, false]]);
			expect(group.children).toEqual([shared, draft]);
			const { readFileSync } = await import('node:fs');
			expect(readFileSync(new URL('../../src/lib/export/exportBuilder.js', import.meta.url), 'utf8')).toMatch(/viewPicture\(\{[^}]*local: false/);
		});
		it(`the person's own pictures show it (${mode})`, async () => {
			if (on) cinematic();
			const seen = watch();
			const { viewPicture, viewThumb } = await cover();
			expect(await viewPicture({ maxW: 480 })).toBeTruthy();
			expect(await viewThumb(256)).toBeTruthy();
			expect(seen).toEqual([[true, true], [true, true]]);
		});
	}

	it('the draft comes back when the drawing throws', async () => {
		const { viewPicture } = await cover();
		renderer.render = () => {
			throw new Error('lost');
		};
		await expect(viewPicture({ maxW: 480, local: false })).rejects.toThrow('lost');
		expect(group.children).toEqual([shared, draft]);
	});

	// the view on: the draft is lifted first and put back last, with four other steps between. One that throws must not
	// leave it out of the scene, or the next autosave is written without it
	/** a helper at the scene root that cannot be hidden (`at: 'hide'`) or cannot be shown again (`at: 'show'`) */
	const stubborn = (at) => {
		const grid = new THREE.Object3D();
		grid.name = 'editor-grid';
		let visible = true;
		Object.defineProperty(grid, 'visible', {
			get: () => visible,
			set(v) {
				if (at === (v ? 'show' : 'hide')) throw new Error('stuck');
				visible = v;
			}
		});
		scene.add(grid);
		return grid;
	};
	const leaves = async () => (await cover()).viewPicture({ width: 630, height: 500, lights: true, clean: true, local: false });
	it('view on, a step of the set-up throws: the draft is back in the scene', async () => {
		cinematic();
		const seen = watch();
		stubborn('hide');
		await expect(leaves()).rejects.toThrow('stuck');
		expect(seen).toEqual([]); // premise: it threw before the drawing
		expect(group.children).toEqual([shared, draft]);
	});
	it('view on, a step of the way back throws: the draft is back in the scene, and so is all else', async () => {
		cinematic();
		const seen = watch();
		const grid = stubborn('show');
		const { captureHeld } = await import('../../src/lib/captureHold.js');
		const helperLayer = await import('../../src/lib/helperLayer.js');
		const before = [captureHeld(), helperLayer.markersAreHidden()];
		await expect(leaves()).rejects.toThrow('stuck');
		expect(seen).toEqual([[true, false]]); // premise: it was drawn without the draft
		expect(grid.visible).toBe(false); // premise: this is the step that threw
		expect(group.children).toEqual([shared, draft]);
		expect([captureHeld(), helperLayer.markersAreHidden()]).toEqual(before);
	});
});

describe('who asks', () => {
	it('every cover goes through the helper: nothing else draws the view and reads its canvas', async () => {
		const { readFileSync } = await import('node:fs');
		for (const file of ['lib/export/exportBuilder.js', 'lib/export/gallerySubmit.js', 'lib/cloudPlugin.js', 'components/menu/ViewportMenu.svelte', 'lib/chat/attachments.js', 'components/menu/checkpoints/CheckpointTimeline.svelte']) {
			const text = readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8');
			expect(text, file).toContain('render/cover.js');
			expect(text, file).not.toMatch(/\br(enderer)?\.render\(scene, cam/);
		}
		const covers = ['lib/export/exportBuilder.js', 'lib/export/gallerySubmit.js', 'lib/cloudPlugin.js'];
		for (const file of covers) expect(readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8'), file).toContain('lights: true');
	});
});
