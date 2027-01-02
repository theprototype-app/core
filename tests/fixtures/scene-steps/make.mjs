// Writes the four hand-made scene files of this folder (one per upgrade step, see README.md).
// Run once from the repository root: node tests/fixtures/scene-steps/make.mjs
// The files are committed; run it again only to ADD a file (a shipped fixture is never rewritten:
// its bytes are what the step's test and the save corpus hold).
import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { writeFileSync, existsSync } from 'node:fs';

const HERE = new URL('.', import.meta.url);
let serial = 0;
/** a stable uuid: the fixtures must not change between two runs */
const uuid = () => '5ce9e57e-0000-4000-8000-' + String(++serial).padStart(12, '0');
const stamp = (object) => {
	object.traverse((o) => {
		o.uuid = uuid();
		if (o.geometry) o.geometry.uuid = uuid();
		if (o.material) o.material.uuid = uuid();
		if (o.shadow?.camera) o.shadow.camera.uuid = uuid();
		if (o.target) o.target.uuid = uuid();
	});
	return object;
};
const mesh = (name, geometry, userData = {}) => {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x8899aa }));
	m.name = name;
	Object.assign(m.userData, userData);
	return m;
};
/** the scene file an old build wrote: `extra` holds the fields under test */
const payload = (name, appVersion, objects, extra = {}) => ({
	id: 'scene-steps-' + name,
	name,
	createdAt: 1700000000000,
	format: 1,
	appVersion,
	count: objects.length,
	thumbnail: null,
	objects: objects.map((o) => {
		o.updateMatrix();
		o.traverse((c) => c.updateMatrix());
		return stamp(o).toJSON();
	}),
	animated: [],
	animations: {},
	graphs: { scene: { nodes: [], edges: [] } },
	nodes: [],
	edges: [],
	annotations: [],
	joints: [],
	camera: null,
	...extra
});
const write = (file, data) => {
	const url = new URL(file, HERE);
	if (existsSync(url)) return console.log('kept   ', file);
	writeFileSync(url, zipSync({ 'session.json': strToU8(JSON.stringify(data)) }, { mtime: new Date('2026-12-09T00:00:00Z') }));
	console.log('written', file);
};

// ---- U03: spot lights that keep an aim point (the model before 1.10) --------------------------
{
	const floor = mesh('Floor', new THREE.BoxGeometry(8, 0.2, 8));
	floor.position.y = -0.1;
	const plain = new THREE.SpotLight(0xffffff, 2);
	plain.name = 'Spot';
	plain.position.set(2, 3, 2);
	plain.userData.spotTarget = [2, 0, -2];
	// one inside a group that is moved, turned and scaled unevenly: the look-at is a WORLD aim
	const rig = new THREE.Group();
	rig.name = 'Rig';
	rig.position.set(-3, 1, 1);
	rig.rotation.set(0.4, -1.1, 0.25);
	rig.scale.set(1.5, 1.5, 1.5);
	const inner = new THREE.SpotLight(0xffeecc, 1);
	inner.name = 'Rig spot';
	inner.position.set(0.5, 2, -0.5);
	inner.rotation.set(0.3, 0.2, 0.1);
	inner.userData.spotTarget = [-1, 0, 4];
	inner.userData.note = 'kept';
	rig.add(inner);
	// straight down: up and the way are parallel
	const down = new THREE.SpotLight(0xffffff, 1);
	down.name = 'Down spot';
	down.position.set(0, 5, 0);
	down.userData.spotTarget = [0, 0, 0];
	// a spot that already aims by rotation, and another light that happens to carry the key
	const modern = new THREE.SpotLight(0xffffff, 1);
	modern.name = 'Modern spot';
	modern.position.set(4, 4, 4);
	modern.rotation.set(-0.8, 0.6, 0);
	const point = new THREE.PointLight(0xffffff, 1);
	point.name = 'Point';
	point.userData.spotTarget = [1, 1, 1];
	write('spot-target.tpscene', payload('spot-target', '1.9.0', [floor, plain, rig, down, modern, point]));
}

// ---- U04: v1 animations (one from-to segment and one bezier per track, no clips) --------------
{
	const door = mesh('Door', new THREE.BoxGeometry(1, 2, 0.1));
	const lift = mesh('Lift', new THREE.BoxGeometry(1, 0.2, 1));
	const lamp = mesh('Lamp', new THREE.SphereGeometry(0.3));
	const objects = [door, lift, lamp];
	const data = payload('anim-v1', '1.12.0', objects);
	const [d, l, m] = data.objects.map((row) => row.object.uuid);
	data.animations = {
		// one eased track, with an id
		[d]: { tracks: [{ id: 't1', channel: 'rot.y', from: 0, to: 1.5708, bezier: [0.42, 0, 0.58, 1] }], duration: 2, loop: 'pingpong', changedAt: 1700000001000 },
		// two tracks, no ids, no bezier on one, no duration (the 2 s default), a name
		[l]: { name: 'Ride', tracks: [{ channel: 'pos.y', from: 1, to: 5, bezier: [0.25, 0.1, 0.25, 1] }, { channel: 'pos.x', from: -2, to: 2 }], loop: 'loop' },
		// a clip set from a later build whose one track is still v1 ("anything in between"), beside a keyed one
		[m]: {
			clips: {
				glow: { name: 'Glow', duration: 4, loop: 'once', tracks: [{ id: 'g1', channel: 'scale.x', from: 1, to: 2, bezier: [0, 0, 1, 1] }, { id: 'g2', channel: 'pos.y', keys: [{ t: 0, v: 0 }, { t: 4, v: 1 }] }] }
			},
			active: 'glow',
			changedAt: 1700000002000
		}
	};
	write('anim-v1.tpscene', data);
}

// ---- U05: a file that does not say whether the default walker is on (every save before 1.96) ---
{
	const ground = mesh('Ground', new THREE.BoxGeometry(20, 0.2, 20));
	ground.position.y = -0.1;
	const step = mesh('Step', new THREE.BoxGeometry(1, 0.3, 1));
	step.position.set(0, 0.15, -3);
	write(
		'walker-absent.tpscene',
		payload('walker-absent', '1.95.0', [ground, step], { formatMinor: 4, physics: { gravity: [0, -9.81, 0], play: { interaction: 'grab', grounded: true, simOnPlay: false }, changedAt: 1700000003000 } })
	);
}

// ---- U06: building blocks known only by their name (created before the collider hint) ---------
{
	const shape = () => new THREE.BoxGeometry(1, 1, 1);
	const at = (m, x) => ((m.position.x = x), m);
	const objects = [
		at(mesh('Wedge', shape()), 0), // no hint: hull
		at(mesh('Stairs', shape()), 2), // no hint: hull
		at(mesh('Arch', shape()), 4), // no hint: the exact mesh
		at(mesh('Corner', shape()), 6), // no hint: the exact mesh
		at(mesh('Arch', shape(), { colliderHint: 'hull' }), 8), // the old hint on a concave block: the exact mesh
		at(mesh('Wedge', shape(), { colliderHint: 'box' }), 10), // a hint of its own: kept
		at(mesh('Arch', shape(), { geometryParams: { gtype: 'Sphere' } }), 12), // a stock primitive named like a block: its own kind
		at(mesh('Gate', shape()), 14), // any other name: nothing to infer
		at(mesh('Corner', shape(), { colliderHint: 'trimesh' }), 16) // already what the step would write
	];
	const yard = new THREE.Group();
	yard.name = 'Yard';
	yard.add(at(mesh('Stairs', shape()), 18)); // a block inside a group
	objects.push(yard);
	write('blocks-by-name.tpscene', payload('blocks-by-name', '1.20.0', objects));
}
