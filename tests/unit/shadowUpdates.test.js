// mac-shadow-cubes: a shadow map is drawn only when it must be (src/lib/render/shadowUpdates.js). Real three
// objects and lights, and a stand-in for three's WebGLShadowMap.render that keeps its exact skip rule
// (renderer-wide autoUpdate / needsUpdate, then per light `shadow.autoUpdate === false && !shadow.needsUpdate`),
// so what this suite counts is what three would draw.
import { describe, test, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';

/** @type {typeof import('../../src/lib/render/shadowUpdates.js')} */
let su;

function fakeRenderer() {
	/** @type {string[]} */
	const drawn = [];
	const sm = {
		enabled: true,
		autoUpdate: true,
		needsUpdate: false,
		type: /** @type {number} */ (THREE.PCFShadowMap),
		/** @param {any[]} lights @param {any} _scene @param {any} camera */
		render(lights, _scene, camera) {
			if (this.enabled === false) return;
			if (this.autoUpdate === false && this.needsUpdate === false) return;
			for (const l of lights) {
				const sh = l.shadow;
				if (sh.autoUpdate === false && sh.needsUpdate === false) continue;
				if (sh.map === null) sh.map = { fake: true };
				if (l.isPointLight) {
					const far = l.distance || sh.camera.far;
					if (far !== sh.camera.far) {
						sh.camera.far = far;
						sh.camera.updateProjectionMatrix();
					}
				} else sh.updateMatrices(l, camera);
				drawn.push(l.name);
				sh.needsUpdate = false;
			}
			this.needsUpdate = false;
		}
	};
	return { shadowMap: sm, domElement: null, drawn };
}

/** @param {string} name @param {number[]} at @param {number} distance */
function pointLight(name, at, distance = 5) {
	const l = new THREE.PointLight(0xffffff, 1, distance);
	l.name = name;
	l.castShadow = true;
	l.position.fromArray(at);
	return l;
}

/** @param {string} name @param {number[]} at */
function box(name, at) {
	/** @type {THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>} */
	const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial());
	m.name = name;
	m.castShadow = true;
	m.position.fromArray(at);
	return m;
}

function world() {
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
	camera.position.set(0, 2, 10);
	const r = fakeRenderer();
	su.installShadowUpdates(r);
	/** the lights three's shadow list would hold (castShadow, visible) */
	const lights = () => {
		/** @type {any[]} */
		const out = [];
		scene.traverseVisible((o) => {
			if (/** @type {any} */ (o).isLight && /** @type {any} */ (o).castShadow) out.push(o);
		});
		return out;
	};
	/** one display frame: returns the lights drawn */
	const frame = async () => {
		scene.updateMatrixWorld();
		camera.updateMatrixWorld();
		r.shadowMap.render(lights(), scene, camera);
		await Promise.resolve();
		return r.drawn.splice(0).sort();
	};
	return { scene, camera, r, frame };
}

beforeEach(async () => {
	vi.resetModules();
	su = await import('../../src/lib/render/shadowUpdates.js');
});

describe('a static scene draws its shadow maps once', () => {
	test('first frame draws every light, then nothing', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [20, 3, 0]), box('b1', [0, 1, 0]));
		expect(await w.frame()).toEqual(['A', 'B']);
		for (let i = 0; i < 5; i++) expect(await w.frame()).toEqual([]);
		const st = su.shadowUpdateStats();
		expect(st.drawnLastFrame).toBe(0);
		expect(st.drawn).toBe(2);
		expect(st.faces).toBe(12);
	});

	test('a second render() in the same frame redraws nothing', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), box('b1', [0, 1, 0]));
		w.scene.updateMatrixWorld();
		const list = [w.scene.children[0]];
		w.r.shadowMap.render(list, w.scene, w.camera);
		w.r.shadowMap.render(list, w.scene, w.camera);
		await Promise.resolve();
		expect(w.r.drawn).toEqual(['A']);
	});

	test('later passes of a frame that draw the scene with its casters hidden (overlay passes) redraw nothing', async () => {
		const w = world();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), b);
		await w.frame();
		for (let i = 0; i < 3; i++) {
			w.scene.updateMatrixWorld();
			const list = [w.scene.children[0]];
			w.r.shadowMap.render(list, w.scene, w.camera);
			b.visible = false;
			w.r.shadowMap.render(list, w.scene, w.camera);
			b.visible = true;
			await Promise.resolve();
		}
		expect(w.r.drawn).toEqual([]);
	});

	test('a light moved inside the frame redraws at once; markShadowsDirty does for a caster change', async () => {
		const w = world();
		const a = pointLight('A', [0, 3, 0]);
		const b = box('b1', [0, 1, 0]);
		w.scene.add(a, b);
		await w.frame();
		w.scene.updateMatrixWorld();
		w.r.shadowMap.render([a], w.scene, w.camera);
		a.position.x = 1;
		a.updateMatrixWorld();
		w.r.shadowMap.render([a], w.scene, w.camera);
		expect(w.r.drawn.splice(0)).toEqual(['A']);
		b.visible = false;
		su.markShadowsDirty('screenshot');
		w.r.shadowMap.render([a], w.scene, w.camera);
		b.visible = true;
		await Promise.resolve();
		expect(w.r.drawn).toEqual(['A']);
	});

	test('switched off (the A/B), every frame draws every light, as three does', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), box('b1', [0, 1, 0]));
		su.setShadowUpdatesEnabled(false);
		for (let i = 0; i < 3; i++) expect(await w.frame()).toEqual(['A']);
		expect(/** @type {any} */ (w.scene.children[0]).shadow.autoUpdate).toBe(true);
	});

	// r187-leak-fix: the Cinematic view's WebGPU renderer draws the same lights with three's shadow nodes, which
	// redraw a map only on shadow.needsUpdate || shadow.autoUpdate: a light left autoUpdate false kept a stale map.
	// shadow-needsupdate: the view drives the redraw-on-change itself (renderHeldShadows); `node` stands in for
	// three's ShadowNode.updateBefore
	/** @param {any} scene @param {string[]} drawn @param {(l: any) => boolean} [built] */
	const node = (scene, drawn, built = () => true) => () =>
		scene.traverseVisible((/** @type {any} */ l) => {
			if (!l.isLight || !l.castShadow || !built(l)) return;
			const sh = l.shadow;
			if (!(sh.needsUpdate || sh.autoUpdate)) return;
			if (sh.map === null) sh.map = { fake: true };
			if (!l.isPointLight) sh.updateMatrices(l);
			drawn.push(l.name);
			sh.needsUpdate = false;
		});
	/** @param {ReturnType<typeof world>} w @param {(l: any) => boolean} [built] */
	const heldWorld = (w, built) => {
		/** @type {string[]} */
		const drawn = [];
		const render = node(w.scene, drawn, built);
		return async () => {
			w.scene.updateMatrixWorld();
			w.camera.updateMatrixWorld();
			su.renderHeldShadows(w.scene, w.camera, render);
			await Promise.resolve();
			return drawn.splice(0).sort();
		};
	};

	test('held (the Cinematic view is live): every map redraws once on enter, then nothing in a static scene', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [20, 3, 0]), box('b1', [0, 1, 0]));
		expect(await w.frame()).toEqual(['A', 'B']);
		const shadows = w.scene.children.slice(0, 2).map((l) => /** @type {any} */ (l).shadow);
		su.holdShadowUpdates(true);
		expect(su.shadowUpdatesHeld()).toBe(true);
		const frame = heldWorld(w);
		expect(await frame()).toEqual(['A', 'B']);
		for (let i = 0; i < 3; i++) expect(await frame()).toEqual([]);
		expect(shadows.map((s) => s.autoUpdate)).toEqual([false, false]);
		expect(su.shadowUpdateStats().drawnLastFrame).toBe(0);
	});

	test('held: a caster moved, built, hidden or removed redraws the lights it touches at once, and only those', async () => {
		const w = world();
		const b1 = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [20, 3, 0]), b1);
		su.holdShadowUpdates(true);
		const frame = heldWorld(w);
		expect(await frame()).toEqual(['A', 'B']);
		b1.position.x = 1;
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
		const b2 = box('b2', [20, 1, 0]);
		w.scene.add(b2);
		expect(await frame()).toEqual(['B']);
		b2.visible = false;
		expect(await frame()).toEqual(['B']);
		w.scene.remove(b1);
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
	});

	test('held: a move is seen in the frame it happens (the check brings the world matrices up to date itself)', async () => {
		const w = world();
		const b1 = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), b1);
		su.holdShadowUpdates(true);
		/** @type {string[]} */
		const drawn = [];
		const render = node(w.scene, drawn);
		const frame = () => (su.renderHeldShadows(w.scene, w.camera, render), drawn.splice(0));
		expect(frame()).toEqual(['A']);
		await Promise.resolve();
		b1.position.x = 1; // no updateMatrixWorld: three's render() would do it, after the check
		expect(frame()).toEqual(['A']);
	});

	test('held: a light moved, a new light and a light switched to cast redraw; a light that stops casting is left alone', async () => {
		const w = world();
		const A = pointLight('A', [0, 3, 0]);
		w.scene.add(A, box('b1', [0, 1, 0]));
		su.holdShadowUpdates(true);
		const frame = heldWorld(w);
		expect(await frame()).toEqual(['A']);
		A.position.y = 4;
		expect(await frame()).toEqual(['A']);
		const B = pointLight('B', [20, 3, 0]);
		w.scene.add(B);
		expect(await frame()).toEqual(['B']);
		B.castShadow = false;
		expect(await frame()).toEqual([]);
		B.castShadow = true;
		expect(await frame()).toEqual(['B']);
		expect(await frame()).toEqual([]);
	});

	test('held: a light whose shadow node is not built yet stays owed until three draws it', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), box('b1', [0, 1, 0]));
		su.holdShadowUpdates(true);
		let built = false;
		const frame = heldWorld(w, () => built);
		for (let i = 0; i < 3; i++) expect(await frame()).toEqual([]);
		built = true;
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
	});

	test('held: needsUpdate set by three itself (a new shadow node, setupShadowMap) is kept, not cleared', async () => {
		const w = world();
		const A = pointLight('A', [0, 3, 0]);
		w.scene.add(A, box('b1', [0, 1, 0]));
		su.holdShadowUpdates(true);
		const frame = heldWorld(w);
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
		A.shadow.needsUpdate = true;
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
	});

	test('held and switched off (the A/B): every frame draws every light; switched on again, on a change only', async () => {
		const w = world();
		const A = pointLight('A', [0, 3, 0]);
		w.scene.add(A, box('b1', [0, 1, 0]));
		su.holdShadowUpdates(true);
		const frame = heldWorld(w);
		expect(await frame()).toEqual(['A']);
		su.setShadowUpdatesEnabled(false);
		for (let i = 0; i < 3; i++) expect(await frame()).toEqual(['A']);
		expect(A.shadow.autoUpdate).toBe(true);
		su.setShadowUpdatesEnabled(true);
		expect(await frame()).toEqual(['A']);
		for (let i = 0; i < 3; i++) expect(await frame()).toEqual([]);
		expect(A.shadow.autoUpdate).toBe(false);
	});

	test('held: a WebGL pass that still runs draws every map and leaves the holder its flags', async () => {
		const w = world();
		const A = pointLight('A', [0, 3, 0]);
		const b1 = box('b1', [0, 1, 0]);
		w.scene.add(A, b1);
		expect(await w.frame()).toEqual(['A']);
		su.holdShadowUpdates(true);
		const frame = heldWorld(w);
		expect(await frame()).toEqual(['A']);
		for (let i = 0; i < 2; i++) expect(await w.frame()).toEqual(['A']);
		expect(A.shadow.autoUpdate).toBe(false);
		expect(A.shadow.needsUpdate).toBe(false);
		expect(await frame()).toEqual([]);
	});

	test('not held: renderHeldShadows only renders', async () => {
		const w = world();
		const A = pointLight('A', [0, 3, 0]);
		w.scene.add(A, box('b1', [0, 1, 0]));
		expect(await w.frame()).toEqual(['A']);
		const frame = heldWorld(w);
		for (let i = 0; i < 2; i++) expect(await frame()).toEqual([]);
		expect(su.renderHeldShadows(w.scene, w.camera, () => 7)).toBe(7);
	});

	test('the hold released: every light redraws once, then only on a change again', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), box('b1', [0, 1, 0]));
		expect(await w.frame()).toEqual(['A']);
		su.holdShadowUpdates(true);
		su.holdShadowUpdates(false);
		expect(su.shadowUpdatesHeld()).toBe(false);
		expect(await w.frame()).toEqual(['A']);
		for (let i = 0; i < 3; i++) expect(await w.frame()).toEqual([]);
		expect(/** @type {any} */ (w.scene.children[0]).shadow.autoUpdate).toBe(false);
	});
});

describe('a lost and restored context (107b-int-3: render-seam, cinematic-water)', () => {
	test("three's restore builds a NEW shadowMap: it is wrapped too, and every light draws again", async () => {
		const w = world();
		const canvas = new EventTarget();
		const r = fakeRenderer();
		/** @type {any} */ (r).domElement = canvas;
		su.installShadowUpdates(r);
		w.scene.add(pointLight('A', [0, 3, 0]), box('b1', [0, 1, 0]));
		const lights = [w.scene.children[0]];
		const frame = async () => {
			w.scene.updateMatrixWorld();
			r.shadowMap.render(lights, w.scene, w.camera);
			await Promise.resolve();
			return r.drawn.splice(0);
		};
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
		// what three's onContextRestore -> initGLContext does: a fresh WebGLShadowMap on the renderer
		const fresh = fakeRenderer();
		r.shadowMap = fresh.shadowMap;
		fresh.shadowMap.render = fresh.shadowMap.render.bind(Object.assign(fresh.shadowMap, {}));
		r.drawn = fresh.drawn;
		canvas.dispatchEvent(new Event('webglcontextrestored'));
		expect(/** @type {any} */ (r.shadowMap).__shadowUpdates).toBeTruthy();
		expect(await frame()).toEqual(['A']);
		expect(await frame()).toEqual([]);
		// a second restore wires nothing twice (one listener per renderer)
		canvas.dispatchEvent(new Event('webglcontextrestored'));
		expect(await frame()).toEqual(['A']);
	});
});

describe('what makes a map redraw', () => {
	test('a caster moving INSIDE a light range redraws that light only', async () => {
		const w = world();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [20, 3, 0]), b);
		await w.frame();
		b.position.x = 0.5;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('a caster moving out of a range is seen by the light it left', async () => {
		const w = world();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [20, 3, 0]), b);
		await w.frame();
		b.position.x = 19;
		expect(await w.frame()).toEqual(['A', 'B']);
	});

	test('a caster far from every light redraws nothing', async () => {
		const w = world();
		const b = box('far', [60, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), b);
		await w.frame();
		b.position.z = 3;
		expect(await w.frame()).toEqual([]);
	});

	test('a sub-micron jitter (a resting physics body) is no move', async () => {
		const w = world();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), b);
		await w.frame();
		b.position.y += 1e-7;
		expect(await w.frame()).toEqual([]);
	});

	test('added, hidden, shown, castShadow off and removed casters redraw', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]));
		await w.frame();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(b);
		expect(await w.frame()).toEqual(['A']);
		b.visible = false;
		expect(await w.frame()).toEqual(['A']);
		b.visible = true;
		expect(await w.frame()).toEqual(['A']);
		b.castShadow = false;
		expect(await w.frame()).toEqual(['A']);
		b.castShadow = true;
		await w.frame();
		w.scene.remove(b);
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('a parent hidden hides its casters', async () => {
		const w = world();
		const g = new THREE.Group();
		g.add(box('b1', [0, 1, 0]));
		w.scene.add(pointLight('A', [0, 3, 0]), g);
		await w.frame();
		g.visible = false;
		expect(await w.frame()).toEqual(['A']);
	});

	test('a shape change (new geometry, edited vertices, material side) redraws', async () => {
		const w = world();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), b);
		await w.frame();
		b.geometry = new THREE.SphereGeometry(0.4);
		expect(await w.frame()).toEqual(['A']);
		b.geometry.attributes.position.needsUpdate = true;
		expect(await w.frame()).toEqual(['A']);
		b.material.side = THREE.DoubleSide;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('instance matrices changing redraw', async () => {
		const w = world();
		const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial(), 4);
		im.castShadow = true;
		w.scene.add(pointLight('A', [0, 3, 0]), im);
		await w.frame();
		im.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0.5, 0, 0));
		im.instanceMatrix.needsUpdate = true;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('instances rewritten with the same matrices (kit instancing refills per pass) redraw nothing', async () => {
		const w = world();
		const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial(), 4);
		im.castShadow = true;
		w.scene.add(pointLight('A', [0, 3, 0]), im);
		await w.frame();
		for (let i = 0; i < 3; i++) {
			im.instanceMatrix.needsUpdate = true;
			expect(await w.frame()).toEqual([]);
		}
		im.count = 3;
		expect(await w.frame()).toEqual(['A']);
	});

	test('instances jittering like resting physics bodies (the Tavern barrels in Play) redraw nothing; drift that adds up does', async () => {
		const w = world();
		const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial(), 2);
		im.castShadow = true;
		im.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0.3, 0.1, 0));
		im.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-0.3, 0.1, 0));
		w.scene.add(pointLight('A', [0, 3, 0]), im);
		await w.frame();
		const a = im.instanceMatrix.array;
		// diag-creep2: a kit batch of two resting barrels moved by ~2.5e-9 a frame, every frame
		for (let f = 0; f < 5; f++) {
			a[1] += f % 2 ? 3e-9 : -3e-9;
			a[16 + 13] += 2e-6;
			im.instanceMatrix.needsUpdate = true;
			expect(await w.frame()).toEqual([]);
		}
		// 5 x 2e-6 is inside MATRIX_EPS of the recorded matrix; another 1e-5 is a move
		a[16 + 13] += 1e-5;
		im.instanceMatrix.needsUpdate = true;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('a skinned caster in range redraws its light every frame', async () => {
		const w = world();
		const bone = new THREE.Bone();
		const geo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
		const n = geo.attributes.position.count;
		geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
		geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
		const sk = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
		sk.add(bone);
		sk.bind(new THREE.Skeleton([bone]));
		sk.castShadow = true;
		sk.position.set(0, 1, 0);
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [40, 3, 0]), sk);
		await w.frame();
		// a playing clip: the pose moves every frame
		for (let i = 0; i < 3; i++) {
			bone.rotation.z = 0.2 * (i + 1);
			expect(await w.frame()).toEqual(['A']);
		}
		// a rig standing still (an idle remote avatar with no clip) draws nothing new
		expect(await w.frame()).toEqual([]);
		expect(await w.frame()).toEqual([]);
	});

	test('a morph influence changing redraws, a still one does not', async () => {
		const w = world();
		const geo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
		geo.morphAttributes.position = [geo.attributes.position.clone()];
		const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
		m.updateMorphTargets();
		m.castShadow = true;
		w.scene.add(pointLight('A', [0, 3, 0]), m);
		await w.frame();
		expect(await w.frame()).toEqual([]);
		/** @type {number[]} */ (m.morphTargetInfluences)[0] = 0.5;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('the light itself moving or changing range redraws it', async () => {
		const w = world();
		const a = pointLight('A', [0, 3, 0]);
		w.scene.add(a, box('b1', [0, 1, 0]));
		await w.frame();
		a.position.x = 1;
		expect(await w.frame()).toEqual(['A']);
		a.distance = 8;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('a map size change (map disposed) redraws it', async () => {
		const w = world();
		const a = pointLight('A', [0, 3, 0]);
		w.scene.add(a, box('b1', [0, 1, 0]));
		await w.frame();
		a.shadow.mapSize.set(256, 256);
		a.shadow.map = null;
		expect(await w.frame()).toEqual(['A']);
	});

	test('a light leaving the shadow list and coming back redraws', async () => {
		const w = world();
		const a = pointLight('A', [0, 3, 0]);
		w.scene.add(a, pointLight('B', [3, 3, 0]), box('b1', [0, 1, 0]));
		await w.frame();
		a.castShadow = false;
		expect(await w.frame()).toEqual([]);
		a.castShadow = true;
		expect(await w.frame()).toEqual(['A']);
	});

	test('markShadowsDirty redraws every light once', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [20, 3, 0]));
		await w.frame();
		su.markShadowsDirty('play');
		expect(await w.frame()).toEqual(['A', 'B']);
		expect(await w.frame()).toEqual([]);
		expect(su.shadowUpdateStats().lastReason).toBe('play');
	});

	test('the shadow map switched back on (lightParams asks with needsUpdate), or a new type, redraws everything', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]));
		await w.frame();
		w.r.shadowMap.enabled = false;
		expect(await w.frame()).toEqual([]);
		w.r.shadowMap.enabled = true;
		w.r.shadowMap.needsUpdate = true;
		expect(await w.frame()).toEqual(['A']);
		w.r.shadowMap.type = THREE.BasicShadowMap;
		expect(await w.frame()).toEqual(['A']);
	});

	test('a pass that switches the shadow map off around itself (postprocessing depth pass) redraws nothing', async () => {
		const w = world();
		w.scene.add(pointLight('A', [0, 3, 0]), box('b1', [0, 1, 0]));
		await w.frame();
		for (let i = 0; i < 3; i++) {
			w.scene.updateMatrixWorld();
			const list = [w.scene.children[0]];
			w.r.shadowMap.render(list, w.scene, w.camera);
			w.r.shadowMap.enabled = false;
			w.r.shadowMap.render(list, w.scene, w.camera);
			w.r.shadowMap.enabled = true;
			await Promise.resolve();
		}
		expect(w.r.drawn).toEqual([]);
	});

	test('a pass that turns autoUpdate off still draws nothing (TRAA, PiP, water)', async () => {
		const w = world();
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), b);
		await w.frame();
		b.position.x = 0.4;
		w.r.shadowMap.autoUpdate = false;
		expect(await w.frame()).toEqual([]);
		w.r.shadowMap.autoUpdate = true;
		// the move was not lost: the next pass that may draw does
		expect(await w.frame()).toEqual(['A']);
	});

	test('a light run by hand (autoUpdate false before us) is left alone', async () => {
		const w = world();
		const a = pointLight('A', [0, 3, 0]);
		a.shadow.autoUpdate = false;
		a.shadow.needsUpdate = true;
		w.scene.add(a);
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
		a.shadow.needsUpdate = true;
		expect(await w.frame()).toEqual(['A']);
	});
});

describe('spot, directional and sun lights', () => {
	test('a spot light draws when a caster in its range moves', async () => {
		const w = world();
		const s = new THREE.SpotLight(0xffffff, 1, 10, 0.6);
		s.name = 'S';
		s.castShadow = true;
		s.position.set(0, 5, 0);
		const b = box('b1', [0, 1, 0]);
		w.scene.add(s, s.target, b);
		expect(await w.frame()).toEqual(['S']);
		expect(await w.frame()).toEqual([]);
		b.position.x = 0.3;
		expect(await w.frame()).toEqual(['S']);
	});

	test('a directional light: only casters inside its shadow box', async () => {
		const w = world();
		const d = new THREE.DirectionalLight();
		d.name = 'D';
		d.castShadow = true;
		d.position.set(0, 10, 0);
		Object.assign(d.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 30 });
		d.shadow.camera.updateProjectionMatrix();
		const inside = box('in', [0, 1, 0]);
		const outside = box('out', [40, 1, 0]);
		w.scene.add(d, d.target, inside, outside);
		await w.frame();
		outside.position.z = 1;
		expect(await w.frame()).toEqual([]);
		inside.position.z = 1;
		expect(await w.frame()).toEqual(['D']);
	});

	test('a view-fitted projection (the budgeted shadow) that moves redraws', async () => {
		const w = world();
		const d = new THREE.DirectionalLight();
		d.name = 'D';
		d.castShadow = true;
		d.position.set(0, 10, 0);
		const sh = /** @type {any} */ (d.shadow);
		const orig = sh.updateMatrices;
		let fit = 0;
		sh.updateMatrices = function (/** @type {any} */ l, /** @type {any} */ cam) {
			orig.call(this, l, cam);
			this.camera.projectionMatrix.makeOrthographic(fit - 2, fit + 2, 2, -2, 0.5, 30);
		};
		w.scene.add(d, d.target, box('b1', [0, 1, 0]));
		await w.frame();
		expect(await w.frame()).toEqual([]);
		fit = 1;
		expect(await w.frame()).toEqual(['D']);
	});
});

describe('the cube budget (moving case)', () => {
	test('at most N cube lights per frame, oldest first, none starved', async () => {
		const w = world();
		const lights = ['A', 'B', 'C'].map((n, i) => pointLight(n, [i * 0.5, 3, 0], 10));
		const b = box('b1', [0, 1, 0]);
		w.scene.add(...lights, b);
		// a light with no map yet is never held back
		expect(await w.frame()).toEqual(['A', 'B', 'C']);
		su.setShadowCubeBudget(1);
		/** @type {string[]} */
		const seen = [];
		for (let i = 0; i < 6; i++) {
			b.position.x = 0.1 * (i + 1);
			const drawn = await w.frame();
			expect(drawn.length).toBe(1);
			seen.push(...drawn);
		}
		// round robin: each light within every 3 frames
		expect(seen.slice(0, 3).sort()).toEqual(['A', 'B', 'C']);
		expect(seen.slice(3, 6).sort()).toEqual(['A', 'B', 'C']);
		// the held ones catch up once the caster stops
		const last = seen[5];
		const a = await w.frame();
		const c = await w.frame();
		expect(a.length).toBe(1);
		expect(c.length).toBe(1);
		expect([...a, ...c, last].sort()).toEqual(['A', 'B', 'C']);
		expect(await w.frame()).toEqual([]);
		expect(su.shadowUpdateStats().held).toBeGreaterThan(0);
	});

	test('the budget never holds back spot or directional lights', async () => {
		const w = world();
		const s = new THREE.SpotLight(0xffffff, 1, 10, 0.6);
		s.name = 'S';
		s.castShadow = true;
		s.position.set(0, 5, 0);
		const b = box('b1', [0, 1, 0]);
		w.scene.add(pointLight('A', [0, 3, 0]), pointLight('B', [1, 3, 0]), s, s.target, b);
		await w.frame();
		su.setShadowCubeBudget(1);
		b.position.x = 0.2;
		const drawn = await w.frame();
		expect(drawn).toContain('S');
		expect(drawn.filter((n) => n !== 'S').length).toBe(1);
	});

	test('Infinity / 0 means every light', async () => {
		su.setShadowCubeBudget(0);
		expect(su.shadowUpdateStats().cubeBudget).toBe(null);
		su.setShadowCubeBudget(2);
		expect(su.shadowUpdateStats().cubeBudget).toBe(2);
	});
});

describe('hair and fur', () => {
	test('a coat is drawn again when it says its shape is another one, and only then', async () => {
		const w = world();
		const coat = /** @type {any} */ (box('coat', [0, 1, 0]));
		w.scene.add(pointLight('A', [0, 3, 0]), coat);
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
		coat.shadowShape = 1;
		expect(await w.frame()).toEqual(['A']);
		expect(await w.frame()).toEqual([]);
	});

	test('while coats move, all of them in one frame of three, and the last shape gets its own', async () => {
		const w = world();
		const [a, b] = [box('a', [0, 1, 0]), box('b', [1, 1, 0])].map((x) => /** @type {any} */ (x));
		w.scene.add(pointLight('A', [0, 3, 0]), a, b);
		await w.frame();
		for (let i = 0; i < 4; i++) await w.frame();
		let n = 0;
		for (let i = 1; i <= 9; i++) {
			a.shadowShape = b.shadowShape = i;
			n += (await w.frame()).length;
		}
		expect(n).toBe(3);
		for (let i = 0; i < 3; i++) n += (await w.frame()).length;
		expect(n).toBe(4);
		for (let i = 0; i < 5; i++) expect(await w.frame()).toEqual([]);
	});
});
