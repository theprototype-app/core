// fix-autosave-stamp-2: a READ-ONLY VIEW of a three.js tree for a serialiser that walks it.
//
// Autosave used to DETACH spawner copies and turn kit roots into stubs on the LIVE scene, and the
// file exports used to splice drafts out of it, all for the length of an ASYNC GLTF export. Anything
// that ran in that window saw (and could lose) the temporary state: a sync missed the detached
// objects, a userData write to a stub was thrown away by the restore, a delete was undone by it.
//
// A view node is `Object.create(live)`: every property reads through to the live object (uuid,
// name, matrix, geometry, material, `instanceof`), and only `children` and `userData` are its own.
// GLTFExporter, `Object3D.traverse` and `Object3D.clone` read `children` as an array and nothing
// else, so the exporter writes exactly the bytes it wrote from the parked tree, while the live
// tree is never touched. Only the nodes on the path to a change are wrapped; the rest are the
// live objects themselves. Nothing is ever ADDED to a view node's children (no `.add`): its
// `parent` still points at the live parent, which no exporter reads.
//
// Imports one leaf.

import { followsOf } from './rig/halfMark.js'; // a helper bone is a joint too

/**
 * @param {any} root
 * @param {{skip?: Iterable<any>, patch?: Map<any, {userData?: any, children?: any[], geometry?: any, material?: any, pose?: ReturnType<typeof poseOf>}>}} [changes]
 *   `skip`: nodes left out (with their subtree); `patch`: nodes shown with their own userData and/or
 *   children list (a kit stub: its stub userData, no children)
 * @returns {any} `root` itself when nothing under it changes, else its view
 */
export function exportView(root, changes = {}) {
	const skip = new Set(changes.skip ?? []);
	const patch = changes.patch ?? new Map();
	if (!root || (!skip.size && !patch.size)) return root;
	// every ancestor (up to root) of a skipped or patched node needs its own children list
	/** @type {Set<any>} */
	const onPath = new Set();
	for (const node of [...skip, ...patch.keys()]) {
		if (node === root) continue;
		/** @type {any} */
		let up = node.parent;
		/** @type {any[]} */
		const chain = [];
		while (up && up !== root) {
			chain.push(up);
			up = up.parent;
		}
		if (up !== root) continue; // not under this root
		chain.forEach((n) => onPath.add(n));
		onPath.add(root);
	}
	if (!onPath.size && !patch.has(root)) return root;
	/** @param {any} node @returns {any} */
	const viewOf = (node) => {
		const own = patch.get(node);
		if (!own && !onPath.has(node)) return node;
		const view = Object.create(node);
		if (own?.userData !== undefined) view.userData = own.userData;
		if (own?.geometry !== undefined) view.geometry = own.geometry; // fw-mesh-features: a subdivided surface
		if (own?.material !== undefined) view.material = own.material; // gltf-bake-export: the baked look's copy
		// three defines these as fixed properties of the live object, so an assignment would not make them the view's own
		if (own?.pose) for (const [key, value] of Object.entries(own.pose)) Object.defineProperty(view, key, { value, enumerable: true, configurable: true, writable: true });
		const kids = own?.children ?? node.children;
		view.children = onPath.has(node) ? kids.filter((/** @type {any} */ c) => !skip.has(c)).map(viewOf) : [...kids];
		return view;
	};
	return viewOf(root);
}

/** A copy of where a node stands now, for a view that keeps it while the live node moves on. @param {any} node */
export function poseOf(node) {
	return {
		position: node.position.clone(),
		quaternion: node.quaternion.clone(),
		scale: node.scale.clone(),
		matrix: node.matrix.clone(),
		visible: node.visible
	};
}

/**
 * The same `patch` map with the present pose of every node in `nodes` added, or null when a view cannot hold them: a
 * bone is found by its live object (a skin's joints), so a node that is one, or hangs on one, is never wrapped.
 * @param {any} root @param {any[]} nodes @param {Map<any, any>} patch @returns {Map<any, any> | null}
 */
export function withPoses(root, nodes, patch) {
	const out = new Map(patch);
	for (const node of nodes) {
		for (let up = node; up && up !== root; up = up.parent) if (up.isBone || followsOf(up)) return null;
		out.set(node, { ...out.get(node), pose: poseOf(node) });
	}
	return out;
}

/** the material fields a motion clip drives (animationPreview's look channels) */
const LOOK = ['opacity', 'transparent', 'metalness', 'roughness', 'emissiveIntensity', 'color', 'emissive'];

/**
 * What the pose parks hold (`nodes`: clips, the Timeline, constraints, swinging bones), copied out so the live scene can
 * go on: `patch` with their poses added, the poses of bones and of what hangs on them (never wrapped, see withPoses),
 * and their materials as they look now.
 * @param {any} root @param {Iterable<any>} nodes @param {Map<any, any>} patch
 * @returns {{patch: Map<any, any>, matrices: Map<string, number[]>, looks: Map<any, any>}}
 */
export function freezeHeld(root, nodes, patch) {
	const out = new Map(patch);
	/** @type {Map<string, number[]>} */
	const matrices = new Map();
	/** @type {Map<any, any>} */
	const looks = new Map();
	for (const node of new Set(nodes)) {
		for (const m of [node.material].flat()) {
			if (!m || looks.has(m)) continue;
			const look = Object.create(m);
			for (const key of LOOK) if (m[key] !== undefined) Object.defineProperty(look, key, { value: m[key]?.isColor ? m[key].clone() : m[key], enumerable: true, configurable: true, writable: true });
			looks.set(m, look);
		}
		let bone = false;
		for (let up = node; up && up !== root; up = up.parent) bone ||= !!up.isBone || !!followsOf(up);
		if (bone) {
			node.updateMatrix();
			matrices.set(node.uuid, node.matrix.toArray());
			continue;
		}
		const own = out.get(node);
		const userData = own?.userData ?? { ...node.userData };
		// the lens is written in place; a constraint's weight replaces the list
		if (!own?.userData && userData.camera) userData.camera = { ...userData.camera };
		out.set(node, { ...own, userData, pose: own?.pose ?? poseOf(node) });
	}
	return { patch: out, matrices, looks };
}

/**
 * Write each material in `looks` as it was frozen: another mesh may share it, so it is swapped where the writer reads
 * materials, not per mesh. Returns the exporter.
 * @template T @param {T} exporter @param {Map<any, any>} looks @returns {T}
 */
export function withLooks(exporter, looks) {
	if (looks.size)
		/** @type {any} */ (exporter).register((/** @type {any} */ writer) => {
			const process = writer.processMaterialAsync.bind(writer);
			writer.processMaterialAsync = (/** @type {any} */ material, /** @type {any} */ geometry) => process(looks.get(material) ?? material, geometry);
			return {};
		});
	return exporter;
}

/** Put the frozen matrices into the written nodes (found by the uuid in their extras). @param {any} gltf @param {Map<string, number[]>} matrices */
export function putMatrices(gltf, matrices) {
	if (matrices.size)
		for (const n of gltf?.nodes ?? []) {
			const m = matrices.get(n.extras?.__uuid);
			if (m) n.matrix = m;
		}
}
