// The chase wall in the app: what chaseHost.js needs, read from the live session. LAZY with it (kit/runtime.js).
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, globalScene, objectsGroup } from '../../stores/sceneStore';
import { peerPlayModes } from '../../stores/appStore';
import { gameFeelActive } from '../gameFeel';
import { gameState } from '../gameState';
import { reducedMotion } from '../motion';
import { pathOf } from '../path/pathRuntime.js';
import { backToStart, otherPlayerIds } from '../playSpawn';
import { sessionNow } from '../sessionClock';
import { kit, kitIsAuthority } from '../kit/runtime.js';
import { createChaseHost } from './chaseHost.js';
import { MAX_TRACK_POINTS } from './chaseWallCore.js';

const _v = new THREE.Vector3();

/** who already reached the finish: the wall leaves them alone */
const home = () => new Set((kit.impls.race?.extra?.standings?.() ?? []).filter((/** @type {any} */ r) => r.finished).map((/** @type {any} */ r) => r.id));

/** a Path object as the walker sees it, at most MAX_TRACK_POINTS points, both ends kept @param {any} config @returns {number[][] | null} */
export function wallPoints(config) {
	if (Array.isArray(config?.points)) return config.points;
	const view = pathOf(get(objectsGroup), config?.path);
	if (!view) return null;
	const all = (view.schedule?.spans ?? []).flatMap((/** @type {any} */ sp) => sp.pts);
	const pts = all.length > 1 ? all : view.points.map((p) => p.pos);
	if (pts.length <= MAX_TRACK_POINTS) return pts;
	return Array.from({ length: MAX_TRACK_POINTS }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (MAX_TRACK_POINTS - 1))]);
}

function me() {
	/** @type {any} */
	const camera = get(globalCamera);
	if (!gameFeelActive() || !camera?.getWorldPosition || kit.impls.race?.finished?.()) return null;
	return camera.getWorldPosition(_v).toArray();
}

function others() {
	/** @type {any} */
	const scene = get(globalScene);
	const modes = /** @type {any} */ (get(peerPlayModes)) ?? {};
	const done = home();
	const out = [];
	for (const id of otherPlayerIds(true)) {
		if (modes[id] !== 'playing' || done.has(id)) continue;
		const rig = scene?.getObjectByName(id);
		if (!rig?.isObject3D) continue;
		rig.getWorldPosition(_v);
		// AvatarRig parks a body with no pose yet at exactly (0, 1000, 0)
		if (_v.x !== 0 || _v.y !== 1000 || _v.z !== 0) out.push({ id, at: _v.toArray() });
	}
	return out;
}

const host = createChaseHost(kit.impls.chase.host, {
	now: sessionNow,
	isAuthority: kitIsAuthority,
	me,
	others,
	held: () => ['paused', 'over'].includes(get(gameState).state),
	points: wallPoints,
	restart: () => backToStart('caught'),
	calm: () => !!get(reducedMotion)
});

export const tickChase = host.tick;
export const chaseDebug = host.debug;
