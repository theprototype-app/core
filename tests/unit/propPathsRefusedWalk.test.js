// @ts-nocheck — fixture targets built ad hoc (the checkJs rule for test fixtures)
// 107b-int-1 (claude:9 row, 29 Nov) — ONE WALK OVER THE WHOLE PROPERTY-PATH TABLE (107b-props objects + 107b-scene
// scene / cameras / joints): no path reaches a Settings page, an account value or anything in the refused set
// (sign-in, account, settings, consent, publishing, connected apps, payment). Two halves:
//   1. every path the table can produce, walked through each registered area's own `fields()` on real targets
//      (lights of every type, a physics mesh, a decal, a camera, a scripted object, the scene, a joint), is
//      checked word by word against the refused set, and the area ids are pinned: a new area comes through here;
//   2. every file of the table is read: none imports a settings / account / consent / publishing / payment
//      module, and none touches storage (localStorage, safeStorage, cookies, IndexedDB) or the network itself.
//      Writes go through the Inspector's own setters, which is the table's rule.
import { describe, it, expect, vi } from 'vitest';
// runes modules the setters' imports reach (not run here: the walk reads fields, it writes nothing)
vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { areasOf, describeArea, planWrites } from '../../src/lib/ai/propPaths/core.js';
import '../../src/lib/ai/propPaths/areas/index.js';
import { sceneJoints } from '../../src/lib/joints.js';
import { flowGraphs } from '../../src/stores/flowStore.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';

const DIR = path.resolve(__dirname, '../../src/lib/ai/propPaths');

/** the refused set, as words a path or a field label could carry */
const REFUSED = /sign.?in|log.?in|account|setting|preference|privacy|consent|grant|permission|publish|connected.?app|oauth|token|password|payment|billing|card|subscri|cookie|storage|session|userdata|__proto__|prototype|constructor/i;

function fixtures() {
	const lights = [new THREE.PointLight(), new THREE.SpotLight(), new THREE.DirectionalLight(), new THREE.HemisphereLight(), new THREE.RectAreaLight(), new THREE.AmbientLight()];
	const crate = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	crate.name = 'Crate';
	crate.userData.physics = { body: 'dynamic', mass: 2, collider: 'box' };
	crate.userData.tags = ['coin'];
	const decal = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
	decal.userData.decal = { image: '', width: 1, height: 1, depth: 0.2, opacity: 1 };
	const cam = new THREE.Group();
	cam.userData.camera = { fov: 50, near: 0.1, far: 1000 };
	const cut = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); // section-cut
	cut.userData.sectionCut = { on: true, flip: false, visitors: true };
	const rope = new THREE.Mesh(new THREE.SphereGeometry(), new THREE.MeshStandardMaterial()); // cloth and ropes
	rope.userData.rope = { length: 2, b: { at: [1, 0, 0] } };
	const fox = /** @type {any} */ (new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())); // a model with a shape key
	fox.geometry.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(72), 3)];
	fox.morphTargetDictionary = { blink: 0 };
	fox.morphTargetInfluences = [0];
	const group = new THREE.Group();
	group.add(fox);
	objectsGroup.set(/** @type {any} */ (group));
	const scripted = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	flowGraphs.set({ ...get(flowGraphs), [scripted.uuid]: { nodes: [{ id: 'n1', type: 'script', data: { code: '' } }], edges: [] } });
	sceneJoints.set([{ id: 'j1', kind: 'revolute', a: crate.uuid, b: decal.uuid, anchorA: [0, 0, 0], anchorB: [0, 0, 0], axis: [0, 1, 0] }]);
	return { object: [...lights, crate, decal, cam, cut, rope, fox, scripted], scene: [null, {}], joint: [{ id: 'j1' }] };
}

/** every path an area can answer on a target, with its label (describe's own walk) */
function pathsOf(area, o) {
	if (!area.applies(o)) return [];
	return describeArea(area, o).fields.map((r) => ({ path: String(r.path), label: String(r.label ?? ''), options: (r.options ?? []).map(String), readOnly: !!r.readOnly, o }));
}

describe('107b-int-1: the whole props / scene path table never reaches the refused set', () => {
	const F = fixtures();
	const walked = { object: [], scene: [], joint: [] };
	for (const kind of /** @type {const} */ (['object', 'scene', 'joint'])) for (const area of areasOf(kind)) for (const o of F[kind]) walked[kind].push(...pathsOf(area, o).map((r) => ({ ...r, area: area.id })));

	it('the table is exactly the areas the two lanes shipped (a new area must come through this walk)', () => {
		expect(areasOf('object').map((a) => a.id)).toEqual(['object', 'light', 'physics', 'decal', 'tags', 'variants', 'layer', 'script', 'face', 'camera', 'sectionCut', 'cloth', 'rope', 'breakable', 'visitorClick', 'surface', 'joints']);
		expect(areasOf('scene').map((a) => a.id)).toEqual(['world', 'play', 'embed']);
		expect(areasOf('joint').map((a) => a.id)).toEqual(['joint']);
	});

	it('every area answers paths on these targets (the walk covers the whole table)', () => {
		for (const kind of /** @type {const} */ (['object', 'scene', 'joint'])) for (const area of areasOf(kind)) expect(walked[kind].some((r) => r.area === area.id), kind + ':' + area.id).toBe(true);
		expect(walked.object.length + walked.scene.length + walked.joint.length).toBeGreaterThan(100);
	});

	it('no WRITABLE path, label or choice names a refused surface; a read-only mention is pinned and refused on write', () => {
		const all = [...walked.object, ...walked.scene, ...walked.joint];
		expect(all.every((r) => r.path.length > 0)).toBe(true);
		const hit = (r) => REFUSED.test(r.path) || REFUSED.test(r.label) || r.options.some((x) => REFUSED.test(x));
		// 102b-embed (row 11), the brief's AI line (claude:9): the embed allow-list of parent origins is PREPARE ONLY. The AI
		// fills a pending list; nothing is live until the person presses Confirm in Publish > Settings, and `embed.origins`
		// itself is read-only (below). The ONE pinned writable mention. NEEDS claude:2's security read (claude:9 closed):
		// dropping row 11's AI area drops this pin.
		const PREPARE_ONLY = ['embed.prepareOrigins'];
		expect(all.filter((r) => hit(r) && !r.readOnly && !PREPARE_ONLY.includes(r.path)).map((r) => r.path)).toEqual([]);
		const origins = all.find((r) => r.path === 'embed.origins');
		expect(origins?.readOnly).toBe(true);
		const live = planWrites(areasOf('scene'), origins.o, [['embed.origins', 'https://example.com']]);
		expect(live.plan).toEqual([]);
		// the one read-only mention: whether players of the PUBLISHED game may share moments (the person's own Configure
		// Scene ▸ Play choice). Listed so the agent can say it, never written: a set on it is refused, nothing planned
		expect([...new Set(all.filter((r) => hit(r) && !PREPARE_ONLY.includes(r.path)).map((r) => r.path))]).toEqual(['play.moments']);
		const [moments] = all.filter((r) => r.path === 'play.moments');
		const plan = planWrites(areasOf('scene'), moments.o, [['play.moments', false]]);
		expect(plan.errors?.length ?? 0).toBeGreaterThan(0);
		expect(JSON.stringify(plan.errors)).toMatch(/read.?only/i);
		expect(plan.plan).toEqual([]);
		for (const r of all) expect(r.path === r.area || r.path.startsWith(r.area + '.'), r.path).toBe(true);
	});

	it('no file of the table imports a refused module or touches storage, cookies or the network itself', () => {
		const files = fs.readdirSync(DIR, { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => path.join(DIR, String(f)));
		expect(files.length).toBeGreaterThan(14);
		const FORBIDDEN_IMPORT = /setting|account|auth|consent|grant|privacy|publish|payment|billing|cloud|oauth|connector|safeStorage|profile|community/i;
		const FORBIDDEN_CODE = /\blocalStorage\b|\bsessionStorage\b|\bsafeStorage\b|document\.cookie|\bindexedDB\b|\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon/;
		for (const f of files) {
			const src = fs.readFileSync(f, 'utf8');
			const specs = [...src.matchAll(/(?:import|from)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
			// 102b-embed (row 11): the embed area reads / prepares through the embed leaf (scene data, no network; its one
			// storage key is the device's own list of pages the PERSON allowed, written only by allowOrigins, which this area
			// never imports); pinned with the PREPARE_ONLY row above, same security read
			const pinned = (/** @type {string} */ x) => path.basename(f) === 'scene.js' && x === '$lib/embedSettings.js';
			for (const s of specs) expect(FORBIDDEN_IMPORT.test(s) && !pinned(s), path.basename(f) + ' imports ' + s).toBe(false);
			const code = src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
			expect(FORBIDDEN_CODE.test(code), path.basename(f) + ' touches storage or the network').toBe(false);
		}
	});
});
