// WHERE A MENU HANGS: on a controller in its top-button plane (vrRadialMenu: menuPoseFromController), beside a BARE HAND upright and
// facing the eyes. vrRadialMenu: handMenuPose picks. A tracked hand's ray has no fixed roll and no buttons, so the controller's tilt put the menu upside down there.
import * as THREE from 'three';

/** from the hand to the menu's middle, toward the other hand: the ring (0.132 m) clears the fingers */
const ASIDE = 0.17;
/** and a little over it */
const ABOVE = 0.04;
const UP = new THREE.Vector3(0, 1, 0);

/** upright, its front to the eyes: no roll, whatever the wrist does @param {any} at @param {any} head @returns {any} */
export function facingEyes(at, head) {
	const z = new THREE.Vector3().subVectors(head, at);
	// straight over or under the head "upright" has no answer: keep it as if seen from just in front
	if (Math.hypot(z.x, z.z) < 1e-3) z.z = 1e-3;
	z.normalize();
	const x = new THREE.Vector3().crossVectors(UP, z).normalize();
	return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
}

/**
 * Pure. @param {any} hand the hand's place @param {any} head the eyes @param {string} side 'left' | 'right' @param {number} [lift] metres up
 * @param {number} [aside]
 */
export function bareHandPose(hand, head, side, lift = 0, aside = ASIDE) {
	const away = new THREE.Vector3(hand.x - head.x, 0, hand.z - head.z);
	if (away.lengthSq() < 1e-6) away.set(0, 0, -1);
	const right = away.normalize().cross(UP);
	const position = hand.clone().addScaledVector(right, side === 'right' ? -aside : aside);
	position.y += ABOVE + lift;
	return { position, quaternion: facingEyes(position, head), bareHand: true };
}

/** a hand the headset calls a controller for less than this is still that hand (one put down nearby is picked up by mistake) */
export const BARE_HOLD_MS = 500;
/** hand -> when a panel last stood beside it bare @type {Map<string, number>} */
const bareAt = new Map();
/** Was this hand bare a moment ago? Its panel then stays where it is, it does not jump to the controller. @param {string} hand @param {boolean} bare it is now @param {number} now ms */
export function justBare(hand, bare, now) {
	if (bare) bareAt.set(hand, now);
	return !bare && now - (bareAt.get(hand) ?? -Infinity) < BARE_HOLD_MS;
}

/** the eyes @param {any} renderer */
export const eyesOf = (renderer) => new THREE.Vector3().setFromMatrixPosition(renderer.xr.getCamera().matrixWorld);
