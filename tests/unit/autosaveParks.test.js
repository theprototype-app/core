// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fix-autosave-stamp-2: #773's four follow-ups. Autosave and the file exports hold a GLTF export open
// across awaits (the exporter's node walk awaits materials and textures). Everything they did to the
// LIVE tree for that window — spawner copies detached, kit roots hollowed, drafts spliced out, a park
// a nested save re-applied early, mode-length view state — was seen (and could be lost) by whatever
// ran in it. This suite holds the REAL exporter open in the MIDDLE of its node walk and acts there.
// Mocked: idb (no IndexedDB under node). The export itself is real; a plugin holds its first
// material write until the test opens the gate.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';

globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();

// GLTFExporter writes its buffers as data URIs through FileReader, which node does not have
if (typeof globalThis.FileReader === 'undefined') {
	globalThis.FileReader = class {
		readAsDataURL(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(buf).toString('base64');
				this.onloadend?.();
			});
		}
		readAsArrayBuffer(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = buf;
				this.onloadend?.();
			});
		}
	};
}

// and GLTFLoader's FileLoader (reading the data URIs back) reports through ProgressEvent
if (typeof globalThis.ProgressEvent === 'undefined') {
	globalThis.ProgressEvent = class extends Event {
		constructor(type, init = {}) {
			super(type);
			Object.assign(this, init);
		}
	};
}

/** the export's node walk waits here (its first material write); the test opens it */
let gate = { promise: Promise.resolve(), open: () => {} };
/** called once the walk is held */
let atWalk = null;
let holdNext = false;
const holdWalk = () => {
	let open;
	const promise = new Promise((r) => (open = r));
	gate = { promise, open };
	holdNext = true;
	const reached = new Promise((r) => (atWalk = r));
	return { reached, open };
};
vi.mock('three/addons/exporters/GLTFExporter.js', async (importOriginal) => {
	const real = await importOriginal();
	class HeldExporter extends real.GLTFExporter {
		constructor() {
			super();
			this.register(() => ({
				async writeMaterialAsync() {
					if (!holdNext) return;
					holdNext = false;
					const g = gate;
					atWalk?.();
					await g.promise;
				}
			}));
		}
	}
	return { ...real, GLTFExporter: HeldExporter };
});

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => {
		stored.set(k, v);
	},
	idbDelete: async (k) => {
		stored.delete(k);
	},
	idbKeys: async () => [...stored.keys()]
}));

// the flow runtime's lazy parts reach the page router
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let autosave, objectsGroup, objectToJSON, packRefs, flowRuntime, layers, objectActions, helperLayer, fileHandler, saveAs;
beforeAll(async () => {
	({ objectsGroup } = await import('../../src/stores/sceneStore'));
	({ objectToJSON } = await import('../../src/lib/slotGroups.js'));
	packRefs = await import('../../src/lib/packRefs.js');
	flowRuntime = await import('../../src/lib/flowRuntime.js');
	layers = await import('../../src/lib/layersRuntime.js');
	objectActions = await import('../../src/lib/objectActions.js');
	helperLayer = await import('../../src/lib/helperLayer.js');
	fileHandler = await import('../../src/lib/fileHandler.svelte.js');
	saveAs = await import('../../src/lib/saveAs.js');
	autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
});

const mat = () => new THREE.MeshStandardMaterial();
/** a mesh with a FIXED uuid, so two trees write the same bytes */
const mesh = (name, uuid) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat());
	m.name = name;
	m.uuid = uuid;
	return m;
};

let group, box, crate, kit, kitPiece, layered, other;
beforeEach(() => {
	stored.clear();
	layers.hiddenLayers.set(new Set());
	objectActions.clearIsolation();
	helperLayer.setMarkersHidden(false);
	group = new THREE.Group();
	group.uuid = '00000000-0000-4000-8000-000000000000';
	box = mesh('box', '00000000-0000-4000-8000-000000000001');
	box.position.set(1, 2, 3);
	box.userData.physics = { mass: 2 };
	crate = mesh('crate', '00000000-0000-4000-8000-000000000002');
	crate.userData.transient = true;
	kit = new THREE.Group();
	kit.name = 'kit';
	kit.uuid = '00000000-0000-4000-8000-000000000003';
	kitPiece = mesh('kitPiece', '00000000-0000-4000-8000-000000000004');
	kit.add(kitPiece);
	packRefs.stampPackRef(kit, { pack: 'p', item: 'i', path: 'p/i.glb' }, 'hash-fixture');
	layered = mesh('layered', '00000000-0000-4000-8000-000000000005');
	layered.userData.layer = 'L1';
	other = mesh('other', '00000000-0000-4000-8000-000000000006');
	group.add(box, crate, kit, layered, other);
	objectsGroup.set(group);
});

/** start an autosave and wait until its node walk is held open (at box's material) */
async function autosaveHeld() {
	const h = holdWalk();
	const saving = autosave.debugRequestSave();
	await h.reached;
	return { saving, open: h.open };
}
const snapshotScene = () => [...stored.values()].find((v) => v && typeof v === 'object' && v.scene)?.scene;
const nodeNames = () => (snapshotScene()?.nodes ?? []).map((n) => n.name).filter(Boolean);

describe('1. parks held across autosave\'s async export', () => {
	it('a sync in the window still sees the spawner copy in the scene', async () => {
		const { saving, open } = await autosaveHeld();
		const seen = group.children.includes(crate);
		open();
		await saving;
		expect(seen).toBe(true);
	});

	it('a copy deleted in the window stays deleted', async () => {
		const { saving, open } = await autosaveHeld();
		group.remove(crate);
		open();
		await saving;
		expect(group.children.includes(crate)).toBe(false);
	});

	it('a save in the window sees the kit root whole, not as a stub', async () => {
		const { saving, open } = await autosaveHeld();
		const element = objectToJSON(kit);
		open();
		await saving;
		expect(element.object.userData.packStub).toBeUndefined();
		expect(element.object.children?.length).toBe(1);
	});

	it('a userData write to a kit root in the window is kept', async () => {
		const { saving, open } = await autosaveHeld();
		kit.userData.tag = 'kept';
		open();
		await saving;
		expect(kit.userData.tag).toBe('kept');
		expect(kit.children).toEqual([kitPiece]);
		expect(kit.userData.packStub).toBeUndefined();
	});

	it('the snapshot still leaves the copy out and writes the kit as a stub', async () => {
		const { saving, open } = await autosaveHeld();
		open();
		await saving;
		const nodes = snapshotScene()?.nodes ?? [];
		expect(nodeNames()).not.toContain('crate');
		expect(nodeNames()).not.toContain('kitPiece');
		const stub = nodes.find((n) => n.name === 'kit');
		expect(stub?.extras?.packStub).toBe(true);
		expect(stub?.extras?.packRef?.kids).toEqual([kitPiece.uuid]);
		expect(stub?.children).toBeUndefined();
		// FAS2_DUMP: the byte compare across two trees (the same file on the base and the fix)
		if (process.env.FAS2_DUMP) (await import('node:fs')).writeFileSync(process.env.FAS2_DUMP, JSON.stringify(snapshotScene()));
	});
});

describe('3. nested parks', () => {
	it('a save that parks and restores inside autosave\'s window does not re-hide a layer early', async () => {
		layers.setLayerHidden('L1', true);
		expect(layered.visible).toBe(false);
		const { saving, open } = await autosaveHeld();
		// a synchronous serialiser in the window (a session save, an undo snapshot)
		const restore = flowRuntime.parkAnimatedAtBase();
		restore();
		open();
		await saving;
		expect(nodeNames()).toContain('layered');
		expect(layered.visible).toBe(false); // still hidden on this screen afterwards
	});

	it('only the last holder restores, in any order', () => {
		layers.setLayerHidden('L1', true);
		const a = flowRuntime.parkAnimatedAtBase();
		const b = flowRuntime.parkAnimatedAtBase();
		expect(layered.visible).toBe(true);
		a();
		expect(layered.visible).toBe(true);
		b();
		b();
		expect(layered.visible).toBe(false);
	});
});

describe('4. mode-length view state never reaches a save', () => {
	it('Isolate: the autosave keeps the hidden objects and a session save writes them visible', async () => {
		objectActions.isolateObjects([box.uuid]);
		expect(other.visible).toBe(false);
		const restore = flowRuntime.parkAnimatedAtBase();
		const element = objectToJSON(other);
		restore();
		expect(element.object.visible).not.toBe(false);
		expect(other.visible).toBe(false);
		const { saving, open } = await autosaveHeld();
		open();
		await saving;
		expect(nodeNames()).toContain('other');
		expect(other.visible).toBe(false);
		objectActions.clearIsolation();
		expect(other.visible).toBe(true);
	});

	it('camera preview: the hidden marker is shown for a save', async () => {
		const { startCameraPreview, stopCameraPreview } = await import('../../src/lib/cameraPreview.js');
		const marker = new THREE.Group();
		marker.name = 'cam';
		marker.uuid = '00000000-0000-4000-8000-000000000007';
		marker.userData.camera = { fov: 50 };
		group.add(marker);
		let started = false;
		try {
			started = startCameraPreview(marker.uuid);
		} catch {
			started = marker.visible === false;
		}
		expect(started).toBeTruthy();
		expect(marker.visible).toBe(false);
		const restore = flowRuntime.parkAnimatedAtBase();
		const element = objectToJSON(marker);
		restore();
		expect(element.object.visible).not.toBe(false);
		expect(marker.visible).toBe(false);
		try {
			stopCameraPreview();
		} catch {
			/* the editor's controls are not mounted here */
		}
	});

	it('recording: camera markers are back on layer 0 for a save', () => {
		const marker = mesh('marker', '00000000-0000-4000-8000-000000000008');
		marker.userData.camera = { fov: 50 };
		group.add(marker);
		helperLayer.setMarkersHidden(true);
		expect(marker.layers.mask).not.toBe(1);
		const restore = flowRuntime.parkAnimatedAtBase();
		const element = objectToJSON(marker);
		restore();
		expect(element.object.layers).toBe(1);
		expect(marker.layers.mask).not.toBe(1);
		helperLayer.setMarkersHidden(false);
		expect(marker.layers.mask).toBe(1);
	});

	it('cinematic view: the stand-in materials are swapped back for a save', async () => {
		const { createSwapper } = await import('../../src/lib/cinematic/cinematicView.js');
		const own = new THREE.ShaderMaterial({ vertexShader: 'void main(){}', fragmentShader: 'void main(){}' });
		const shaded = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), own);
		shaded.name = 'shaded';
		group.add(shaded);
		const W = { MeshStandardNodeMaterial: class extends THREE.MeshStandardMaterial {} };
		const swapper = createSwapper(W, group);
		swapper.scan();
		expect(shaded.material).not.toBe(own);
		const restore = flowRuntime.parkAnimatedAtBase();
		const during = shaded.material;
		restore();
		expect(during).toBe(own);
		expect(shaded.material).not.toBe(own);
		swapper.undo();
		expect(shaded.material).toBe(own);
		const again = flowRuntime.parkAnimatedAtBase();
		expect(shaded.material).toBe(own);
		again();
	});
});

describe('2. drafts lifted across an async export', () => {
	let draft;
	beforeEach(() => {
		draft = mesh('draft', '00000000-0000-4000-8000-000000000009');
		draft.userData.__localOnly = true;
		box.add(draft);
		group.remove(crate);
		group.remove(kit);
	});

	async function exportHeld(run) {
		const h = holdWalk();
		const done = run();
		await h.reached;
		return { done, open: h.open };
	}

	it('gltfBytesFor (a whole-scene export): the draft stays in the scene during the export and out of the file', async () => {
		const { done, open } = await exportHeld(() => fileHandler.gltfBytesFor(group, { excludeLocal: true }));
		const inTree = box.children.includes(draft);
		open();
		const bytes = await done;
		const text = new TextDecoder().decode(bytes);
		if (process.env.FAS2_DUMP2) (await import('node:fs')).writeFileSync(process.env.FAS2_DUMP2, text);
		expect(inTree).toBe(true);
		const json = JSON.parse(text);
		expect(json.nodes.map((n) => n.name)).not.toContain('draft');
		expect(json.nodes.map((n) => n.name)).toContain('box');
	});

	it('gltfBytesFor: a draft deleted during the export stays deleted', async () => {
		const { done, open } = await exportHeld(() => fileHandler.gltfBytesFor(group, { excludeLocal: true }));
		box.remove(draft);
		open();
		await done;
		expect(box.children.includes(draft)).toBe(false);
	});

	it('Save as (download .gltf) of an object holding a draft: the draft stays in the scene during the export', async () => {
		const { done, open } = await exportHeld(() => saveAs.saveSelectionAs('download-gltf', [box.uuid], 'sel'));
		const inTree = box.children.includes(draft);
		box.remove(draft); // and a delete in the window holds
		open();
		await done.catch(() => null); // the download anchor needs a DOM; the export ran
		expect(inTree).toBe(true);
		expect(box.children.includes(draft)).toBe(false);
	});

	it('Save as (download .gltf): the file leaves the draft out', async () => {
		let written = null;
		const real = globalThis.document;
		globalThis.document = {
			createElement: () => ({ style: {}, click() {}, remove() {} }),
			body: { appendChild() {}, removeChild() {} }
		};
		const blob = globalThis.Blob;
		const urls = globalThis.URL.createObjectURL;
		globalThis.URL.createObjectURL = (b) => ((written = b), 'blob:x');
		globalThis.URL.revokeObjectURL = () => {};
		try {
			holdNext = false;
			await saveAs.saveSelectionAs('download-gltf', [box.uuid], 'sel');
		} finally {
			globalThis.document = real;
			globalThis.URL.createObjectURL = urls;
		}
		const json = JSON.parse(await written.text());
		expect(json.nodes.map((n) => n.name)).toEqual(['box']);
		expect(blob).toBeDefined();
	});
});

describe('5. a moving object keeps moving while a save is written', () => {
	it('the live object goes on in the window, the snapshot holds its authored place', async () => {
		const { flowGraphs } = await import('../../src/stores/flowStore');
		const { isLocked } = await import('../../src/stores/sceneStore');
		const raf = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = () => 0;
		try {
			isLocked.set(true); // the editor rests motion effects; Play runs them
			globalThis.window = { addEventListener() {}, removeEventListener() {} }; // the runtime starts only in a page
			flowRuntime.startFlowRuntime();
			delete globalThis.window;
			flowGraphs.set({ [other.uuid]: { nodes: [{ id: 'mv', type: 'bounce', position: { x: 0, y: 0 }, data: { height: 3, speed: 1.3 } }], edges: [] } });
			other.position.set(4, 5, 6);
			let now = 1000;
			const tick = () => flowRuntime.pumpFlowTick((now += 100));
			const heights = () => [0, 1, 2].map(() => (tick(), vi.advanceTimersByTime(170), other.position.y));
			vi.useFakeTimers({ toFake: ['Date', 'performance'], now: 1_700_000_000_000 });
			expect(new Set(heights()).size, 'premise: it moves').toBeGreaterThan(1);
			const { saving, open } = await autosaveHeld();
			const inWindow = heights();
			// a second save in the window parks the poses again, and lets go of them after
			const restore = flowRuntime.parkAnimatedAtBase();
			const parkedAt = other.position.y;
			restore();
			const after = other.position.y;
			open();
			await saving;
			expect(new Set(inWindow).size).toBeGreaterThan(1);
			expect(parkedAt).toBe(5);
			// back where it stood at once: a frame drawn before the next tick showed it at rest
			expect(after).toBe(inWindow.at(-1));
			const node = (snapshotScene()?.nodes ?? []).find((n) => n.name === 'other');
			expect(node.matrix.slice(12, 15)).toEqual([4, 5, 6]);
		} finally {
			vi.useRealTimers();
			await vi.dynamicImportSettled(); // the runtime's lazy parts
			delete globalThis.window;
			isLocked.set(null);
			flowGraphs.set({});
			globalThis.requestAnimationFrame = raf;
		}
	});

	it('while a script poses bones, the moving objects are held for the whole write', async () => {
		const { flowGraphs } = await import('../../src/stores/flowStore');
		const { isLocked } = await import('../../src/stores/sceneStore');
		const { loadSandbox } = await import('../../src/lib/sandbox/engine.js');
		const scripts = await import('../../src/lib/sandbox/scripts.js');
		await loadSandbox();
		const rig = new THREE.Group();
		const knee = new THREE.Bone();
		knee.name = 'knee';
		rig.add(knee);
		const raf = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = () => 0;
		try {
			isLocked.set(true);
			globalThis.window = { addEventListener() {}, removeEventListener() {} };
			flowRuntime.startFlowRuntime();
			delete globalThis.window;
			flowGraphs.set({ [other.uuid]: { nodes: [{ id: 'mv', type: 'bounce', position: { x: 0, y: 0 }, data: { height: 3, speed: 1.3 } }], edges: [] } });
			other.position.set(4, 5, 6);
			let now = 1_000_000; // later than the ticks of the test before
			vi.useFakeTimers({ toFake: ['Date', 'performance'], now: 1_700_000_000_000 });
			const heights = () => [0, 1, 2].map(() => (flowRuntime.pumpFlowTick((now += 100)), vi.advanceTimersByTime(170), other.position.y));
			expect(new Set(heights()).size, 'premise: it moves').toBeGreaterThan(1);
			expect(scripts.compileInGuest('hold', 'effect', "api.bone('knee').rotateX(0.7);")).toBeFalsy();
			scripts.runEffectInGuest('hold', true, rig, null, {}, 0, {}, {});
			expect(scripts.scriptBonesPosed(), 'premise: a bone is posed').toBe(1);
			const { saving, open } = await autosaveHeld();
			const inWindow = heights();
			open();
			await saving;
			expect(inWindow).toEqual([5, 5, 5]);
		} finally {
			scripts.restoreScriptBones();
			vi.useRealTimers();
			await vi.dynamicImportSettled();
			delete globalThis.window;
			isLocked.set(null);
			flowGraphs.set({});
			globalThis.requestAnimationFrame = raf;
		}
	});

	it('an object that hangs on a bone is left to the old way', async () => {
		const { withPoses } = await import('../../src/lib/exportView.js');
		const bone = new THREE.Bone();
		const hat = mesh('hat', '00000000-0000-4000-8000-00000000000a');
		bone.add(hat);
		group.add(bone);
		expect(withPoses(group, [hat], new Map())).toBe(null);
		expect(withPoses(group, [box], new Map()).get(box).pose.position.toArray()).toEqual([1, 2, 3]);
	});
});

describe('6. the Timeline, motion clips and constraints keep going while a save is written', () => {
	let anim, props, sync, constraints, imports;
	beforeAll(async () => {
		anim = await import('../../src/lib/animationPreview.js');
		props = await import('../../src/lib/propPlayback.js');
		constraints = await import('../../src/lib/rig/constraintRuntime.js');
		imports = await import('../../src/lib/animatedImports.js');
	});
	const savedNode = (name) => snapshotScene().nodes.find((n) => n.name === name);
	const savedAt = (name) => (savedNode(name).matrix ?? new THREE.Matrix4().elements).slice(12, 15);
	const savedMaterial = (name) => {
		const s = snapshotScene();
		return s.materials[s.meshes[savedNode(name).mesh].primitives[0].material];
	};
	const track = (channel, to) => ({ id: channel, channel, keys: [{ t: 0, v: 0 }, { t: 100, v: to }] });
	const clipOn = (object, tracks) => {
		anim.animations.set({ [object.uuid]: { active: 'default', clips: { default: anim.normalizeClip({ duration: 100, loop: 'loop', tracks }) } } });
		return () => {
			anim.stop(object.uuid);
			anim.animations.set({});
			anim.playback.set({});
		};
	};

	it('Timeline: the object goes on, the snapshot holds its authored place', async () => {
		let y = 10;
		const tick = () => (props.applyProps('run', [{ target: other.uuid, path: 'position.y', value: ++y }, { target: other.uuid, path: 'visible', value: 0 }]), other.updateMatrix(), other.position.y);
		other.position.set(4, 5, 6);
		tick();
		const { saving, open } = await autosaveHeld();
		const held = [other.position.y, other.visible];
		const inWindow = [tick(), tick()];
		open();
		await saving;
		expect(held, 'the frame after the save began').toEqual([11, false]);
		expect(inWindow).toEqual([12, 13]);
		expect(other.position.y).toBe(13);
		expect(savedAt('other')).toEqual([4, 5, 6]);
		props.releaseProps('run');
		expect(other.position.y).toBe(5);
	});

	it('motion clip: the object goes on in place and look, the snapshot holds both as authored', async () => {
		other.position.set(4, 5, 6);
		const undo = clipOn(other, [track('pos.y', 50), track('opacity', 0.5), track('metalness', 1)]);
		vi.useFakeTimers({ toFake: ['Date', 'performance'], now: 1_700_000_000_000 });
		try {
			anim.play(other.uuid);
			const tick = () => (vi.advanceTimersByTime(2000), anim.tickAnimationPreview(), other.position.y);
			const before = tick();
			expect(before, 'premise: it moves').toBeGreaterThan(5);
			const { saving, open } = await autosaveHeld();
			const held = other.position.y;
			const inWindow = tick();
			open();
			await saving;
			expect(held).toBeCloseTo(before, 6);
			expect(inWindow).toBeGreaterThan(before);
			expect(other.position.y).toBeCloseTo(inWindow, 6);
			expect(savedAt('other')).toEqual([4, 5, 6]);
			expect(savedMaterial('other').alphaMode).toBeUndefined();
			expect(savedMaterial('other').pbrMetallicRoughness.metallicFactor).toBe(0);
		} finally {
			vi.useRealTimers();
			undo();
		}
	});

	it('a paused clip keeps its shown frame', async () => {
		other.position.set(4, 5, 6);
		const undo = clipOn(other, [track('pos.y', 50)]);
		try {
			anim.scrub(other.uuid, 50);
			const shown = other.position.y;
			expect(shown).toBeGreaterThan(5);
			const { saving, open } = await autosaveHeld();
			const held = other.position.y;
			open();
			await saving;
			expect(held).toBeCloseTo(shown, 6);
			expect(savedAt('other')).toEqual([4, 5, 6]);
		} finally {
			undo();
		}
	});

	it('an object that follows a Timeline target through a constraint goes on with it', async () => {
		constraints.resetConstraintRuntimeForTest();
		box.userData.constraints = [{ id: 'a', kind: 'copy', position: [false, true, false], rotation: false, target: { uuid: other.uuid } }];
		constraints.markConstraintsDirty();
		let y = 10;
		let now = performance.now() / 1000;
		const tick = () => {
			props.applyProps('run', [{ target: other.uuid, path: 'position.y', value: ++y }]);
			group.updateMatrixWorld(true);
			constraints.tickConstraints({ now: (now += 0.02) });
			return box.position.y;
		};
		tick();
		const { saving, open } = await autosaveHeld();
		const inWindow = [tick(), tick()];
		open();
		await saving;
		expect(inWindow).toEqual([12, 13]);
		expect(savedAt('box')).toEqual([1, 2, 3]);
		props.releaseProps('run');
		constraints.resetConstraintRuntimeForTest();
	});

	it('a playing parts clip goes on, the snapshot holds the part at rest', async () => {
		// a clip stamp is a time of day (UTC): pin the clock at noon, so 11:00 is an hour ago whenever this runs
		vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2030, 0, 1, 12) });
		try {
			const flap = mesh('flap', '00000000-0000-4000-8000-00000000000b');
			kitPiece.parent.remove(kitPiece);
			box.add(flap);
			expect(imports.ensureClipModel(box)).toBe(true);
			imports.addClipAction(box.uuid, new THREE.AnimationClip('Up', 100, [new THREE.VectorKeyframeTrack('flap.position', [0, 100], [0, 1, 0, 0, 101, 0])]), 'h');
			imports.setClipPlayback(box.uuid, [{ name: 'Up', loop: false }]);
			imports.setAnimationState(box.uuid, { clip: 'Up', playing: true, speed: 1, at: 11 * 3600 }, false);
			imports.tickAnimatedMixers();
			const shown = flap.position.y;
			expect(shown, 'premise: the clip poses the part').toBeGreaterThan(1);
			const { saving, open } = await autosaveHeld();
			const held = flap.position.y;
			imports.tickAnimatedMixers();
			open();
			await saving;
			expect(held).toBe(shown);
			expect(savedAt('flap')).toEqual([0, 0, 0]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a clip that turns a bone goes on, the snapshot holds the skeleton at rest', async () => {
		const bone = new THREE.Bone();
		bone.name = 'arm';
		bone.position.set(0, 7, 0);
		const hat = mesh('hat', '00000000-0000-4000-8000-00000000000c');
		bone.add(hat);
		other.add(bone);
		const undo = clipOn(other, [track('@arm/pos.x', 50)]);
		try {
			anim.scrub(other.uuid, 50);
			const shown = bone.position.x;
			expect(shown, 'premise: the clip moves the bone').toBeGreaterThan(1);
			const { saving, open } = await autosaveHeld();
			const held = bone.position.x;
			bone.position.x = 40;
			bone.updateMatrix();
			open();
			await saving;
			expect(held).toBeCloseTo(shown, 6);
			expect(savedAt('arm')).toEqual([0, 7, 0]);
		} finally {
			undo();
		}
	});

	it('a light a clip fades and a mesh with two materials are saved as authored', async () => {
		const lamp = new THREE.PointLight(0xffffff, 3);
		const two = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [mat(), mat(), mat(), mat(), mat(), mat()]);
		two.position.set(0, 1, 0);
		group.add(lamp, two);
		const clip = (tracks) => ({ active: 'default', clips: { default: anim.normalizeClip({ duration: 100, loop: 'loop', tracks }) } });
		anim.animations.set({ [lamp.uuid]: clip([track('light.intensity', 50)]), [two.uuid]: clip([track('pos.y', 50)]) });
		try {
			anim.scrub(lamp.uuid, 50);
			anim.scrub(two.uuid, 50);
			expect([lamp.intensity === 3, two.position.y === 1], 'premise: both are driven').toEqual([false, false]);
			const { saving, open } = await autosaveHeld();
			const later = new THREE.PointLight(0xff0000, 9); // added while the save is written
			group.add(later);
			open();
			await saving;
			const snap = [...stored.values()].find((v) => v?.scene);
			const light = (l) => snap.lights.find((e) => e.uuid === l.uuid).element.object.intensity;
			expect(light(lamp)).toBe(3);
			expect(light(later)).toBe(9);
			expect(snap.lights.length).toBe(2);
			const { matrix } = snap.multiMaterial.find((e) => e.uuid === two.uuid).element.object;
			expect(matrix.slice(12, 15)).toEqual([0, 1, 0]);
		} finally {
			anim.stop(lamp.uuid);
			anim.stop(two.uuid);
			anim.animations.set({});
			anim.playback.set({});
		}
	});

	it('a material shared with an object no clip moves is saved as authored too', async () => {
		layered.material = other.material;
		const undo = clipOn(other, [track('opacity', 0.5)]);
		try {
			anim.scrub(other.uuid, 50);
			expect(other.material.opacity).toBeLessThan(1);
			const { saving, open } = await autosaveHeld();
			anim.scrub(other.uuid, 60); // the clip goes on before the writer reaches the material
			open();
			await saving;
			expect(savedMaterial('layered').alphaMode).toBeUndefined();
			expect(savedNode('layered')).toBeTruthy();
		} finally {
			undo();
		}
	});

	it('a reader that parks while a save is held still gets the authored pose, and the motion comes back', () => {
		other.position.set(4, 5, 6);
		let y = 10;
		const tick = () => props.applyProps('run', [{ target: other.uuid, path: 'position.y', value: ++y }]);
		tick();
		const outer = flowRuntime.parkAnimatedAtBase();
		tick();
		const inner = flowRuntime.parkAnimatedAtBase();
		const read = other.position.y;
		inner();
		outer();
		expect(read).toBe(5);
		expect(other.position.y).toBe(12);
		props.releaseProps('run');
		expect(other.position.y).toBe(5);
	});

	it('an animated import is saved at its authored place', async () => {
		const rig = mesh('rig', '00000000-0000-4000-8000-00000000000e');
		const { uuid } = rig;
		rig.position.set(4, 5, 6);
		group.add(rig);
		imports.registerAnimatedImport(rig, [], new ArrayBuffer(8));
		expect(imports.hasAnimatedImport(uuid), 'premise: it is an animated import').toBe(true);
		const tick = (value) => props.applyProps('run', [{ target: uuid, path: 'position.y', value }]);
		tick(11);
		const { saving, open } = await autosaveHeld();
		tick(12);
		open();
		await saving;
		props.releaseProps('run');
		const snap = [...stored.values()].find((v) => v?.scene);
		expect(snap.animated.find((e) => e.uuid === uuid).pos).toEqual([4, 5, 6]);
	});
});
