// 96 P7 (PROTOTYPE) — `measure_motion`: watch a rigged object for a few seconds and GRADE ITS
// WALK, so an agent can tell a good gait from a skating one without looking at video.
//
// Per foot (any bone; the feet / tips by default): a foot is IN CONTACT while it is within
// `contact` metres of the ground below it (a ray down, past the object itself). Slide = how far it
// moved sideways WHILE in contact, summed over every contact (a planted foot should not move at all).
// Also: steps (contact starts), the share of time in contact, and the root's distance and fps over
// the window. Read-only: nothing in the scene changes.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';

/** @param {any} args */
export async function measureMotionTool(args) {
	/** @type {any} */
	const group = get(objectsGroup);
	const want = String(args?.object ?? '');
	const root = group?.getObjectByProperty('uuid', want) ?? group?.children.find((/** @type {any} */ c) => c.name === want);
	if (!root) return { error: 'no object "' + want + '"' };
	/** @type {any[]} */
	const all = [];
	root.traverse((/** @type {any} */ o) => o.isBone && all.push(o));
	if (!all.length) return { error: '"' + root.name + '" has no bones' };
	/** @type {string[]} */
	const names = Array.isArray(args.bones) && args.bones.length ? args.bones.map((/** @type {any} */ n) => String(n)) : all.filter((b) => !b.children.some((/** @type {any} */ c) => c.isBone)).map((b) => b.name);
	/** @type {any[]} */
	const feet = names.map((n) => all.find((b) => b.name === n || b.name.toLowerCase() === n.toLowerCase()));
	const missing = names.filter((/** @type {string} */ _, /** @type {number} */ i) => !feet[i]);
	if (missing.length) return { error: 'no bone ' + missing.join(', ') };
	const seconds = Math.max(0.5, Math.min(30, Number(args.seconds) || 4));
	const contact = Math.max(0.002, Math.min(0.5, Number(args.contact) || 0.03));
	const ray = new THREE.Raycaster();
	const down = new THREE.Vector3(0, -1, 0);
	const others = () => group.children.filter((/** @type {any} */ c) => c !== root && c.visible);
	const groundAt = (/** @type {any} */ p) => {
		ray.set(new THREE.Vector3(p.x, p.y + 1, p.z), down);
		ray.far = 20;
		const hit = ray.intersectObjects(others(), true).find((h) => h.object.visible && !h.object.userData?.helper);
		return hit ? hit.point.y : 0; // no ground object: the editor floor at 0
	};
	const per = feet.map(() => ({ slide: 0, steps: 0, contactFrames: 0, maxSlideStep: 0, cur: 0, inContact: false, last: /** @type {any} */ (null), heights: /** @type {number[]} */ ([]) }));
	let frames = 0;
	let rootDist = 0;
	const rootLast = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
	const t0 = performance.now();
	const p = new THREE.Vector3();
	await new Promise((resolve) => {
		const tick = () => {
			frames++;
			root.updateMatrixWorld(true);
			const rp = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
			rootDist += Math.hypot(rp.x - rootLast.x, rp.z - rootLast.z);
			rootLast.copy(rp);
			feet.forEach((/** @type {any} */ b, /** @type {number} */ i) => {
				const f = per[i];
				b.getWorldPosition(p);
				const h = p.y - groundAt(p);
				f.heights.push(h);
				const touching = h < contact;
				if (touching && f.inContact && f.last) {
					const d = Math.hypot(p.x - f.last.x, p.z - f.last.z);
					f.slide += d;
					f.cur += d;
				}
				if (touching && !f.inContact) {
					f.steps++;
					f.cur = 0;
				}
				if (!touching && f.inContact) f.maxSlideStep = Math.max(f.maxSlideStep, f.cur);
				if (touching) f.contactFrames++;
				f.inContact = touching;
				f.last = p.clone();
			});
			if (performance.now() - t0 >= seconds * 1000) resolve(null);
			else requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	const elapsed = (performance.now() - t0) / 1000;
	const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
	/** @type {any[]} */
	const report = feet.map((/** @type {any} */ b, /** @type {number} */ i) => {
		const f = per[i];
		const sorted = [...f.heights].sort((a, c) => a - c);
		return {
			bone: b.name,
			steps: f.steps,
			contact: r3(f.contactFrames / Math.max(1, frames)),
			slide: r3(f.slide),
			slidePerStep: r3(f.slide / Math.max(1, f.steps)),
			worstStep: r3(Math.max(f.maxSlideStep, f.cur)),
			lowest: r3(sorted[0] ?? 0),
			highest: r3(sorted[sorted.length - 1] ?? 0)
		};
	});
	const totalSlide = report.reduce((/** @type {number} */ s, /** @type {any} */ r) => s + r.slide, 0);
	return {
		seconds: r3(elapsed),
		fps: Math.round(frames / elapsed),
		distance: r3(rootDist),
		feet: report,
		// the one number to grade on: metres a planted foot slid per metre walked (0 = perfect)
		slidePerMetre: r3(totalSlide / Math.max(1e-3, rootDist) / feet.length)
	};
}
