// 65 walk (from the 108 K2 gait spike) — the test bug, built from plain three nodes (pivot groups + boxes), the way
// `rig`'s LEG REACHES A POINT recipe builds a leg: Bug (moves) > Hull (the gait lifts / tilts it,
// holds the IK entries) > Coxa > Femur > Tibia > Foot, one leg per home. A self-contained function
// (no closures) so a suite can hand it to page.evaluate as source and the unit test can call it.
//
// opts: {legs: 2 | 4 | 6 | 8, kind: 'ikchain' | 'ik2', name, mode: 'distance' | 'clock', scale, ikOn: 'hull' | 'root', noWalk}

/** @param {any} THREE @param {any} [opts] */
function buildBug(THREE, opts = {}) {
	const n = opts.legs ?? 6;
	const s = opts.scale ?? 1;
	const kind = opts.kind ?? 'ik2'; // 65: the preset's own IK (Make it walk picks ik2 for these legs)
	const name = opts.name ?? 'Bug';
	const color = opts.color ?? 0x6b8e23;
	const root = new THREE.Group();
	root.name = name;
	const hull = new THREE.Group();
	hull.name = name + ' Hull';
	root.add(hull);
	const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
	const legMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.7 });
	const bodyLen = 0.18 * s * (n / 2);
	const shell = new THREE.Mesh(new THREE.BoxGeometry(0.26 * s, 0.1 * s, bodyLen + 0.1 * s), mat);
	shell.name = name + ' Shell';
	shell.position.set(0, 0.2 * s, 0);
	hull.add(shell);
	const head = new THREE.Mesh(new THREE.BoxGeometry(0.16 * s, 0.08 * s, 0.1 * s), mat);
	head.name = name + ' Head';
	head.position.set(0, 0.21 * s, bodyLen / 2 + 0.1 * s);
	hull.add(head);
	/** a box from a to b (local to `parent`) @param {any} parent @param {number[]} a @param {number[]} b @param {number} w */
	const segment = (parent, a, b, w) => {
		const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
		const m = new THREE.Mesh(new THREE.BoxGeometry(w, w, d.length()), legMat);
		m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
		m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
		m.name = parent.name + ' bone';
		parent.add(m);
	};
	const legs = [];
	const constraints = [];
	const per = n / 2;
	for (let side = 0; side < 2; side++) {
		const sx = side === 0 ? -1 : 1;
		for (let r = 0; r < per; r++) {
			const z = per === 1 ? 0 : bodyLen / 2 - (r * bodyLen) / (per - 1);
			const tag = (side === 0 ? 'L' : 'R') + (r + 1);
			const hip = [sx * 0.12 * s, 0.2 * s, z];
			const knee = [sx * 0.26 * s, 0.3 * s, z * 1.1];
			const ankle = [sx * 0.4 * s, 0.16 * s, z * 1.2];
			const toe = [sx * 0.46 * s, 0, z * 1.25];
			const coxa = new THREE.Group();
			coxa.name = `${name} Coxa ${tag}`;
			coxa.position.set(...hip);
			hull.add(coxa);
			const femur = new THREE.Group();
			femur.name = `${name} Femur ${tag}`;
			femur.position.set(knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]);
			coxa.add(femur);
			const tibia = new THREE.Group();
			tibia.name = `${name} Tibia ${tag}`;
			tibia.position.set(ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]);
			femur.add(tibia);
			const foot = new THREE.Group();
			foot.name = `${name} Foot ${tag}`;
			foot.position.set(toe[0] - ankle[0], toe[1] - ankle[1], toe[2] - ankle[2]);
			tibia.add(foot);
			segment(coxa, [0, 0, 0], femur.position.toArray(), 0.04 * s);
			segment(femur, [0, 0, 0], tibia.position.toArray(), 0.035 * s);
			segment(tibia, [0, 0, 0], foot.position.toArray(), 0.03 * s);
			legs.push({ foot: foot.name, home: toe });
			const id = 'g' + side + r;
			constraints.push(kind === 'ik2' ? { id, kind: 'ik2', bone: foot.name, target: null, weight: 1 } : { id, kind: 'ikchain', bone: foot.name, target: null, count: 3, iterations: 10, weight: 1 });
		}
	}
	// 65: the walk is a constraint on the body; the legs' IK entries sit on the hull (opts.ikOn 'root' = on the body)
	const walk = {
		id: 'walk',
		kind: 'walk',
		hull: hull.name,
		legs,
		stride: 0.16 * s,
		stepHeight: 0.07 * s,
		stepTime: 0.14,
		follow: 0.5,
		mode: opts.mode ?? 'distance'
	};
	if (opts.ikOn === 'root') root.userData.constraints = [walk, ...constraints];
	else {
		hull.userData.constraints = constraints;
		root.userData.constraints = [walk];
	}
	if (opts.noWalk) root.userData.constraints = root.userData.constraints.filter((/** @type {any} */ c) => c.kind !== 'walk');
	return root;
}

module.exports = { buildBug };
