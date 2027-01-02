// VR controls — the shared base: the renderer handle, button edge state, the shared raycaster and temporaries, initVRControls.
// 34 R4 (A5): one concern of src/lib/vr/vrControls.js, which re-exports the public names unchanged.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera } from '../../stores/sceneStore';

/** @type {any} */ export let renderer = null;
/** @type {{menu?: boolean, squeeze?: boolean, stick?: boolean, trigger?: boolean, a?: boolean, mode?: boolean, x?: boolean, ping?: boolean}[]} */
export const previousButtons = [{}, {}];
export const raycaster = new THREE.Raycaster();
export const tempMatrix = new THREE.Matrix4();
export const tempVector = new THREE.Vector3();

/** @param {any} r */
export function initVRControls(r) {
	renderer = r;
}

// play-diet-195: moved here from input.js (re-exported there) -- boot code (Player, splineEdit, tours,
// vrGameInput) reads these before the VR controls chunk loads
/** 194: resolve a controller slot by HANDEDNESS. three's getController(i) is a
 * persistent object; Scene stamps controller.userData.handedness from each
 * 'connected' event, so this survives a hands<->controllers reorder (the raw
 * inputSources index does NOT — that put the radial on the wrong hand). Falls
 * back to the inputSources order if userData isn't stamped yet. @param {string} handedness */
export function controllerIndexFor(handedness) {
	if (renderer) {
		for (let i = 0; i < 2; i++) {
			if (renderer.xr.getController(i)?.userData?.handedness === handedness) return i;
		}
	}
	const session = renderer?.xr.getSession();
	if (!session) return -1;
	return [...session.inputSources].findIndex((source) => source.handedness === handedness);
}

// B2.3: cuboid-bone hand — segment pairs over the 25-joint WebXR order
// (0 wrist; 1-4 thumb; 5-9 index; 10-14 middle; 15-19 ring; 20-24 pinky)
const HAND_BONES = [
	[0, 1], [1, 2], [2, 3], [3, 4],
	[0, 5], [5, 6], [6, 7], [7, 8], [8, 9],
	[0, 10], [10, 11], [11, 12], [12, 13], [13, 14],
	[0, 15], [15, 16], [16, 17], [17, 18], [18, 19],
	[0, 20], [20, 21], [21, 22], [22, 23], [23, 24]
];
const _boneUp = new THREE.Vector3(0, 1, 0);
/** Wrist-local joint positions (flat 75 floats) → ~24 cuboid bone segments
 * {pos:[3], rot:[3], len}. Pure; Player renders these. @param {number[]} flat */
export function handBoneSegments(flat) {
	/** @type {{pos: number[], rot: number[], len: number}[]} */
	const out = [];
	if (!flat || flat.length < 75) return out;
	const v = (/** @type {number} */ i) => new THREE.Vector3(flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]);
	for (const [a, b] of HAND_BONES) {
		const va = v(a);
		const vb = v(b);
		const dir = vb.clone().sub(va);
		const len = Math.max(dir.length(), 0.001);
		const mid = va.add(vb).multiplyScalar(0.5);
		const quat = new THREE.Quaternion().setFromUnitVectors(_boneUp, dir.normalize());
		const e = new THREE.Euler().setFromQuaternion(quat);
		out.push({ pos: [mid.x, mid.y, mid.z], rot: [e.x, e.y, e.z], len });
	}
	return out;
}

/** R-3 'model' hand style: the same bones as handBoneSegments but with
 * per-bone RADII (palm metacarpals thick, fingertips thin) for rounded capsule
 * rendering — reads as a hand rather than a wireframe. Pure. @param {number[]} flat */
export function handModelSegments(flat) {
	const segments = handBoneSegments(flat);
	return segments.map((segment, index) => {
		const [a, b] = HAND_BONES[index];
		const fromWrist = a === 0; // metacarpal
		const isTip = [4, 9, 14, 19, 24].includes(b);
		return { ...segment, r: fromWrist ? 0.011 : isTip ? 0.006 : 0.008 };
	});
}

/**
 * 31 (found by 31-untangle): a THREE.Sprite cannot be raycast without `raycaster.camera` —
 * three warns and Sprite.raycast THROWS on the null camera. Since the VR rays reach module
 * content (G5's beam ends, the bounded teleport's arc and wall probe), one Sprite in a module's
 * group threw inside updateVRControls every frame and aborted it before the grips ran
 * (worldGrab silently dead in Untangle's globe mode). Every VR ray carries the camera the
 * viewer sees through — the XR camera in a session, the editor camera otherwise.
 * @template T @param {T} ray @returns {T}
 */
export function withRayCamera(ray) {
	const camera = renderer?.xr?.isPresenting ? renderer.xr.getCamera() : get(globalCamera);
	if (camera) /** @type {any} */ (ray).camera = camera;
	return ray;
}

const _contentRigQuat = new THREE.Quaternion();
/** 195: rewrite a WORLD pose into the shared CONTENT frame (worldRig-local), in
 * place. VR presence (head + hands) is broadcast in this frame so a two-grip
 * world-grab — which bends the rig instead of moving the camera — repositions you
 * for peers. A no-op when rig is null/identity (desktop + normal VR), so the
 * common presence path is byte-unchanged. Peers render avatars back through their
 * OWN rig (Player's peerFrame), which recovers the world pose.
 * @param {any} rig the worldRig group @param {any} pos THREE.Vector3 (mutated)
 * @param {any} quat THREE.Quaternion (mutated) */
export function worldToContentPose(rig, pos, quat) {
	if (!rig) return;
	rig.updateWorldMatrix(true, false);
	rig.worldToLocal(pos);
	rig.getWorldQuaternion(_contentRigQuat).invert();
	quat.premultiply(_contentRigQuat);
}

/** B2.2: should this frame's vrhands broadcast go out? Pure — the switch-back
 * (hands→controllers) bug was the `!moved && !hasJoints` gate eating the ONE
 * message that tells peers the representation flipped. repChanged forces it.
 * @param {{moved: boolean, hasJoints: boolean, prevLens: number[], lens: number[]}} s */
export function shouldSendHands(s) {
	const repChanged = s.lens[0] !== s.prevLens[0] || s.lens[1] !== s.prevLens[1];
	return s.moved || s.hasJoints || repChanged;
}

// vr-primes-out: here (was vr/input.js, which pulls grip.js) so the boot halves can read a stick without the VR chunk
/** 210: gamepad axes for the physical hand at three.js controller SLOT `slot`.
 * The gamepad lives on the inputSource, whose ORDER can differ from the controller
 * slot order after a hands<->controllers swap (194), so match by the slot's stamped
 * handedness rather than indexing inputSources by the slot. @param {number} slot */
export function axesForSlot(slot) {
	return sourceOfHand(renderer?.xr.getController(slot)?.userData?.handedness)?.gamepad?.axes ?? [];
}

/**
 * The input source of a hand: the one its controller SLOT holds (stamped at 'connected'). A headset can list two
 * sources with one handedness (a tracked hand, and a controller lying beside it); the first of the list by name was
 * then the wrong one part of the time, and a panel beside a bare hand took the controller's tilt. Falls back to the
 * list while no slot is stamped. @param {string | null | undefined} hand @param {any} [r] a renderer (default: the VR one)
 * @returns {any}
 */
export function sourceOfHand(hand, r = renderer) {
	const session = r?.xr?.getSession?.();
	if (!session || !hand) return null;
	const live = Array.from(session.inputSources);
	for (let i = 0; i < 2; i++) {
		const data = r.xr.getController(i)?.userData;
		if (data?.handedness === hand && data.source && live.includes(data.source)) return data.source;
	}
	return live.find((/** @type {any} */ s) => s.handedness === hand) ?? null;
}
