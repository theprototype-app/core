// 111 deform: helpers shared by the lattice suites (lattice-core, lattice-peers, lattice-old-peer).
const h = require('../helpers.cjs');

/** console lines that mean a broken program */
function watchConsole(page, bag) {
	page.on('console', (m) => {
		const t = m.text();
		// (three's own "THREE.TSL: x has been renamed" notices are not errors)
		if (/Shader Error|WebGLProgram|VALIDATE_STATUS|ERROR: 0:|redefinition|undeclared|WGSL|GPUValidation|Invalid ShaderModule|Error while parsing/i.test(t) && !/has been renamed/.test(t)) bag.push(t.slice(0, 1500));
	});
}

/** run an AI tool the way the assistant does */
const tool = (page, name, args) => page.evaluate(({ name, args }) => window.__tp.test.v1.aiTools.executeAiTool(name, args), { name, args });

/** create one primitive, returns its uuid */
async function primitive(page, spec) {
	const r = await tool(page, 'create_objects', { objects: [{ kind: 'primitive', ...spec }] });
	return r?.created?.[0]?.uuid ?? null;
}

/** wait n animation frames in the page */
const frames = (page, n = 3) =>
	page.evaluate(
		(n) =>
			new Promise((r) => {
				const step = () => (n-- > 0 ? requestAnimationFrame(step) : r(true));
				step();
			}),
		n
	);

/** a lattice facade call: mod = latticeActions | latticeRuntime | latticeCore */
const lat = (page, mod, fn, ...args) =>
	page.evaluate(({ mod, fn, args }) => Promise.resolve(window.__tp.test.v1[mod][fn](...args)).then((v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)))), { mod, fn, args });

/** look at a point from a place (the editor camera) */
const lookFrom = (page, from, at) =>
	page.evaluate(
		({ from, at }) =>
			new Promise((r) =>
				window.__tp.test.v1.globalCamera.subscribe((cam) => {
					const s = window.__tp.test.v1;
					cam.position.set(...from);
					cam.lookAt(...at);
					cam.updateMatrixWorld(true);
					// the orbit target follows, or the controls snap the view back on their next update
					s.orbitControls?.subscribe?.((oc) => {
						if (oc?.target) {
							oc.target.set(...at);
							oc.update?.();
						}
					})();
					r(true);
				})()
			),
		{ from, at }
	);

/**
 * The page half: `window.__lx`, small readers and builders every lattice suite uses. Call once per page (and again
 * after a reload).
 */
const installPage = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const THREE = s.THREE;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		const group = () => read(s.objectsGroup);
		const obj = (uuid) => group().getObjectByProperty('uuid', uuid);
		const meshesOf = (o) => {
			const out = [];
			o.traverse((m) => {
				if (m.isMesh && !m.userData?.isLatticeHelper) out.push(m);
			});
			return out;
		};
		window.__lx = {
			read,
			obj,
			byName: (name) => group().children.find((c) => c.name === name)?.uuid ?? null,
			/** every mesh under the object wears an unlit colour (local): interior pixels then depend on position only */
			basic(uuid, color) {
				for (const m of meshesOf(obj(uuid))) m.material = Array.isArray(m.material) ? m.material.map(() => new THREE.MeshBasicMaterial({ color })) : new THREE.MeshBasicMaterial({ color });
			},
			/** deterministic offsets, |v| <= amp */
			irregular(count, amp, seed = 1) {
				const out = [];
				let x = seed * 9301 + 49297;
				for (let i = 0; i < count * 3; i++) {
					x = (x * 9301 + 49297) % 233280;
					out.push(Math.round((x / 233280 - 0.5) * 2 * amp * 1e4) / 1e4);
				}
				return out;
			},
			/**
			 * a plain mesh per drawn mesh, from the CPU's positions (`plain` = from the untouched geometry instead); the
			 * originals hide. The twin carries no lattice: whatever pass draws it draws exactly these positions.
			 */
			twin(uuid, color, plain = false) {
				const owner = obj(uuid);
				const made = window.__lx.twins ?? (window.__lx.twins = []);
				const drawn = plain
					? meshesOf(owner).map((mesh) => ({ mesh, positions: Float32Array.from(mesh.geometry.attributes.position.array) }))
					: s.latticeRuntime.latticeDrawnPositions(owner);
				for (const { mesh, positions } of drawn) {
					const g = new THREE.BufferGeometry();
					g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
					if (mesh.geometry.index) g.setIndex(mesh.geometry.index);
					const twin = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color }));
					twin.matrixAutoUpdate = false;
					mesh.updateWorldMatrix(true, false);
					twin.matrix.copy(mesh.matrixWorld);
					twin.frustumCulled = false;
					twin.userData.isLatticeHelper = true;
					// the stand-in casts the shadow its original cast: in a lit view the floor is part of the frame
					twin.castShadow = mesh.castShadow;
					read(s.globalScene).add(twin);
					made.push({ mesh, twin, was: mesh.visible });
					mesh.visible = false;
				}
				return drawn.length;
			},
			dropTwins() {
				for (const { mesh, twin, was } of window.__lx.twins ?? []) {
					twin.removeFromParent();
					twin.geometry.dispose();
					mesh.visible = was;
				}
				window.__lx.twins = [];
			},
			/** world box of the CPU's drawn positions of every mesh under the object (`plain` = of the untouched geometry) */
			drawnBox(uuid, plain = false) {
				const owner = obj(uuid);
				const box = new THREE.Box3();
				const v = new THREE.Vector3();
				const drawn = plain
					? meshesOf(owner).map((mesh) => ({ mesh, positions: mesh.geometry.attributes.position.array }))
					: s.latticeRuntime.latticeDrawnPositions(owner);
				for (const { mesh, positions } of drawn) {
					mesh.updateWorldMatrix(true, false);
					for (let i = 0; i < positions.length; i += 3) box.expandByPoint(v.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(mesh.matrixWorld));
				}
				return { min: box.min.toArray(), max: box.max.toArray() };
			},
			/** the screen box (0..1, y up) of the CPU's drawn positions through the editor camera */
			screenBox(uuid, plain = false) {
				const owner = obj(uuid);
				const cam = read(s.globalCamera);
				cam.updateMatrixWorld(true);
				const v = new THREE.Vector3();
				let left = 2, right = -2, bottom = 2, top = -2, outside = 0, n = 0;
				const drawn = plain
					? meshesOf(owner).map((mesh) => ({ mesh, positions: mesh.geometry.attributes.position.array }))
					: s.latticeRuntime.latticeDrawnPositions(owner);
				for (const { mesh, positions } of drawn) {
					mesh.updateWorldMatrix(true, false);
					for (let i = 0; i < positions.length; i += 3) {
						v.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(mesh.matrixWorld).project(cam);
						n++;
						if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1) outside++;
						const x = (v.x + 1) / 2, y = (v.y + 1) / 2;
						if (x < left) left = x;
						if (x > right) right = x;
						if (y < bottom) bottom = y;
						if (y > top) top = y;
					}
				}
				return { left, right, bottom, top, outside, n };
			},
			/** count draws of a mesh that carries (or sits under) a lattice the runtime has not attached yet */
			watchPlainDraws() {
				window.__lx.plainDraws = 0;
				if (window.__lx.hooked) return;
				window.__lx.hooked = true;
				const proto = THREE.Mesh.prototype;
				const before = proto.onBeforeRender;
				proto.onBeforeRender = function (...args) {
					// an attached mesh has its OWN onBeforeRender, so this one only ever sees meshes the runtime does not hold
					if (!this.userData?.isLatticeHelper && !this.isInstancedMesh)
						for (let o = this; o; o = o.parent)
							if (o.userData?.lattice && !s.latticeCore.latticeIsNewer(o.userData.lattice)) {
								window.__lx.plainDraws++;
								break;
							}
					return before.apply(this, args);
				};
			},
			ownKeys: (uuid) => ['raycast', 'getVertexPosition', 'onBeforeRender', 'onAfterRender', 'boundingBox', 'boundingSphere'].filter((k) => Object.prototype.hasOwnProperty.call(obj(uuid), k)),
			undoCount: () => read(s.history.undoStack).length,
			/** the stack holds 50 steps and drops the oldest: count steps from a marked entry, never by length */
			undoMark() {
				const stack = read(s.history.undoStack);
				window.__lx.marked = stack[stack.length - 1] ?? null;
			},
			/** undo steps recorded since undoMark (-1 = the marked step is gone from the stack) */
			undoSince() {
				const stack = read(s.history.undoStack);
				if (!window.__lx.marked) return stack.length;
				const at = stack.lastIndexOf(window.__lx.marked);
				return at < 0 ? -1 : stack.length - 1 - at;
			}
		};
	});

module.exports = { h, watchConsole, tool, primitive, frames, lat, lookFrom, installPage };
