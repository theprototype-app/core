// 86-fix (85 S1 pulled forward) — WHERE ARE THE PEOPLE, for the Claude connector. Read-only: the tab's own
// camera (the XR headset's pose in VR) for the person Claude acts as, and every other peer from the avatar
// their camera stream poses (`moveCamera`: a scene object named by peer id, `userData.feet` / `knocked`).
// Everything comes back in the frame create_objects builds in (objectsGroup-local), so a spot can be used as
// a position as it is. `describePose` is the pure half the unit test drives.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { peers, userdata, peerPlayModes } from '../../stores/appStore.js';
import { objectsGroup, globalCamera, globalRenderer, peerHands, lockedObjects, selectedObjects, playing as playingNow } from '../../stores/sceneStore.js';
import { localFeet } from '$lib/avatars/avatarState.js';
import { recentPings, pingWorld } from '$lib/pingLog.js';
import { bodyFrom } from '$lib/ai/bodyUnitsCore.js';
// 108 A2: the people fields. Every one of these is already in the boot graph (peerHandler imports them), so this
// file's chunk does not grow by a module; nothing here sends anything.
import { peerFacts, myDevice } from '$lib/peerFacts';
import { rolesInfo } from '$lib/cloudHooks';
import { sessionHost } from '$lib/connectionState';
import { myKind } from '$lib/inviteStore';
// the scene rows: loaded beside this module like throughCamera (peerScenes reaches levels -> objectActions, which a unit
// test of this file cannot carry); it is in the boot chunk already, so this is no new chunk
/** @type {null | typeof import('$lib/peerScenes')} */
let scenesApi = null;
import('$lib/peerScenes').then((m) => (scenesApi = m), () => {});
import { myClaim } from '$lib/lockHeld';
import { holderOf } from '$lib/lockTrust';
import { personFields, holdersByPeer, contextFields, newestPingOf, DATA_NOTE, agentFields } from './peopleCore.js';
import { agentChatState, agentStatusOf } from '$lib/agentChat.js'; // plan 90 A1: an agent's own status on its row
// 104 B2: which camera the person looks through. Loaded beside this module (it reaches cameraPreview, whose
// graph a unit test of this file cannot carry); a connector answers long after it has landed.
/** @type {null | ((find: (uuid: string) => any) => any)} */
let lookingThrough = null;
import('./throughCamera.js').then((m) => (lookingThrough = m.lookingThrough), () => {});

/** a parked avatar (no live pose yet) sits this high */
export const NO_POSE_Y = 999;

const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100 + 0; // + 0: no -0 in the JSON

/**
 * One person's pose, from a camera-style matrix (looks down its local -Z) already in the build frame.
 * @param {ArrayLike<number>} e the 16 column-major elements
 * @param {number | null} floor the floor under them (build frame), null = not walking (the ground, 0)
 */
export function describePose(e, floor) {
	const p = [e[12], e[13], e[14]];
	if (!p.every(Number.isFinite) || p[1] >= NO_POSE_Y) return { note: 'no live pose yet' };
	const f = [-e[8], -e[9], -e[10]];
	const len = Math.hypot(f[0], f[1], f[2]) || 1;
	const flat = Math.hypot(f[0], f[2]);
	// looking straight up or down: no heading — fall back to the camera's up vector, which then points ahead
	const [hx, hz] = flat > 1e-6 ? [f[0] / flat, f[2] / flat] : [e[4] * -Math.sign(f[1]), e[6] * -Math.sign(f[1])];
	const hl = Math.hypot(hx, hz) || 1;
	const fx = hx / hl,
		fz = hz / hl;
	const y = Number.isFinite(floor) ? /** @type {number} */ (floor) : 0;
	const spot = (/** @type {number} */ d) => [r2(p[0] + fx * d), r2(y), r2(p[2] + fz * d)];
	return {
		position: p.map(r2),
		floor: r2(y),
		eyeHeightAboveFloor: r2(p[1] - y),
		// compass yaw: 0 = looking down -Z, 90 = +X
		yawDeg: Math.round((Math.atan2(fx, -fz) * 180) / Math.PI) + 0,
		forward: f.map((v) => r2(v / len)),
		forwardFlat: [r2(fx), 0, r2(fz)],
		right: [r2(-fz), 0, r2(fx)],
		inFront1_5m: spot(1.5),
		inFront3m: spot(3)
	};
}

const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _v = new THREE.Vector3();

/** @param {string} id */
function nameOf(id) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === id);
	return row?.[1] ? String(row[1]) : '';
}

/**
 * 85b S2: one ping as an agent reads it, in the build frame (it follows the object it landed on).
 * @param {import('$lib/pingCore.js').PingRecord} rec @param {any} group @param {number} now
 */
export function describePing(rec, group, now) {
	const w = pingWorld(rec);
	const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
	const p = group.worldToLocal(w.point.clone());
	const n = w.normal.clone().transformDirection(inv);
	return {
		id: rec.id,
		by: rec.peer,
		...(rec.name ? { name: rec.name } : {}),
		secondsAgo: Math.round((now - rec.time) / 100) / 10,
		position: p.toArray().map(r2),
		normal: n.toArray().map(r2),
		...(w.on ? { on: { uuid: w.on.uuid, name: w.on.name || '' } } : rec.on ? { note: 'the object it was on is gone' } : {})
	};
}

/**
 * @param {{pings?: boolean}} [args] roadmap 85 S2: `pings: true` adds the recent pings (newest first)
 * @returns {{users: any[], pings?: any[], dataNote?: string} | {error: string}} 108 A2: dataNote = names are data
 */
export function whereAreUsers(args) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return { error: 'The 3D view is not ready yet.' };
	let root = group;
	while (root.parent) root = root.parent;
	group.updateWorldMatrix(true, false);
	_inv.copy(group.matrixWorld).invert();
	/** a world matrix into the build frame @param {any} m */
	const local = (m) => _m.multiplyMatrices(_inv, m).elements;
	/** a world floor height into the build frame (straight under `at`) @param {number | null} y @param {ArrayLike<number>} at */
	const floorAt = (y, at) => (y === null || !Number.isFinite(y) ? null : group.worldToLocal(_v.set(at[12], y, at[14])).y);

	const link = /** @type {any} */ (get(peers));
	const me = link?.peer?.id ?? null;
	/** @type {any[]} */
	const users = [];
	const renderer = /** @type {any} */ (get(globalRenderer));
	const inVR = !!renderer?.xr?.isPresenting;
	const cam = inVR ? renderer.xr.getCamera?.() : get(globalCamera);
	// 104 B2: the camera this tab shows full-screen (a preview, a game, a sequence shot, Film, a recording) — its pose
	// IS the render camera's, so the pose below is already that camera's; `through` says which and why
	const through = inVR || !lookingThrough ? null : lookingThrough((uuid) => group.getObjectByProperty('uuid', uuid));
	if (cam) {
		cam.updateWorldMatrix?.(true, false);
		const w = cam.matrixWorld.elements;
		users.push({
			id: me,
			name: nameOf(me ?? ''),
			you: true,
			inVR,
			...describePose(local(cam.matrixWorld), floorAt(localFeet(), w)),
			...(through ? { through: { ...through, note: through.note ?? 'position, forward and inFront are this camera\'s, not where the person stands' } } : {})
		});
	} else users.push({ id: me, name: nameOf(me ?? ''), you: true, note: 'no camera yet' });
	for (const id of link?.openedPeers ? [...link.openedPeers].map(String) : []) {
		const m = root.getObjectByName(id);
		if (!m) {
			users.push({ id, name: nameOf(id), note: 'no live pose yet' });
			continue;
		}
		m.updateWorldMatrix(true, false);
		const w = m.matrixWorld.elements;
		const pose = w[13] >= NO_POSE_Y ? { note: 'no live pose yet' } : describePose(local(m.matrixWorld), floorAt(m.userData?.feet ?? null, w));
		users.push({ id, name: nameOf(id), ...pose, ...(m.userData?.knocked ? { idle: true } : {}) });
	}
	// 85b S6 / S8: body-scale numbers for everyone with a pose; hands for whoever is in VR
	const hands = /** @type {Record<string, any>} */ (get(peerHands) ?? {});
	for (const u of users) {
		if (!u.position || u.through) continue; // 104 B2: a camera's height is no body
		u.body = bodyFrom(u.eyeHeightAboveFloor, u.you && inVR ? xrRoomSide(renderer) : null);
		const h = u.you ? (inVR ? myHands(renderer) : null) : hands[u.id]?.active ? { left: hands[u.id].left?.pos, right: hands[u.id].right?.pos } : null;
		if (h) {
			const toLocal = (/** @type {any} */ p) => (Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) ? group.worldToLocal(_v.fromArray(p)).toArray().map(r2) : null);
			const left = toLocal(h.left);
			const right = toLocal(h.right);
			if (left || right) u.hands = { ...(left ? { left } : {}), ...(right ? { right } : {}), ...(left && right ? { apart: r2(Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2])) } : {}) };
		}
	}
	// 85b S2: everybody's latest ping on their own row; the whole recent list when asked
	const now = Date.now();
	const log = recentPings()
		.slice()
		.sort((a, b) => b.time - a.time);
	for (const u of users) {
		const rec = log.find((p) => p.peer === u.id);
		if (rec) u.latestPing = describePing(rec, group, now);
	}
	// 108 A2: who each of them is (kind, role, device, scene, playing or editing, what they hold) — read only
	addPeopleFields(users, group, me, inVR);
	return { users, ...(args?.pings ? { pings: log.map((rec) => describePing(rec, group, now)) } : {}), dataNote: DATA_NOTE };
}

/**
 * 108 A2: the people fields on every row, from what this tab already holds: the roster (kind), the roles bridge
 * (role), the handshake's device word, the `atscene` and `playmode` presence rows, and the lock table (what each
 * one holds; the person's own selection for them). Nothing is asked of anyone and nothing is sent.
 * @param {any[]} users the rows so far (the person first) @param {any} group objectsGroup @param {string | null} me
 * @param {boolean} inVR this tab presents in a headset
 */
function addPeopleFields(users, group, me, inVR) {
	const roster = /** @type {any[]} */ (get(userdata)) ?? [];
	const rowOf = (/** @type {string | null} */ id) => roster.find((u) => Array.isArray(u) && u[0] === id) ?? null;
	const roles = /** @type {any} */ (get(rolesInfo));
	/** @param {string | null} id @param {boolean} you */
	const roleOf = (id, you) => {
		if (!roles) return null;
		try {
			return you ? roles.myRole ?? null : roles.roleOf?.(id) ?? null;
		} catch {
			return null;
		}
	};
	// the session host: the peer that let us in; none = the person hosts (a tab alone hosts its own session, as status says)
	const host = /** @type {string | null} */ (get(sessionHost));
	const facts = /** @type {Record<string, any>} */ (get(peerFacts) ?? {});
	const hands = /** @type {Record<string, any>} */ (get(peerHands) ?? {});
	const modes = /** @type {Record<string, any>} */ (get(peerPlayModes) ?? {});
	const sc = scenesApi;
	const scenes = /** @type {Record<string, any>} */ (sc ? get(sc.peerScenes) ?? {} : {});
	const priv = !!sc?.amPrivate();
	const mine = priv ? '' : sc?.myScene()?.scene ?? '';
	const table = /** @type {any[]} */ (get(lockedObjects)) ?? [];
	const held = holdersByPeer(
		table.filter((r) => Array.isArray(r)).map((r) => String(r[1])),
		(uuid) => holderOf(table, uuid, myClaim(uuid))
	);
	/** null = not in this scene @type {Map<string, string | null>} */
	const names = new Map();
	const nameOf = (/** @type {string} */ uuid) => {
		if (!names.has(uuid)) {
			const o = group.getObjectByProperty('uuid', uuid);
			names.set(uuid, o ? String(o.name || '') : null);
		}
		return names.get(uuid) ?? null;
	};
	for (const u of users) {
		const you = u.you === true;
		const id = you ? me : u.id;
		Object.assign(
			u,
			personFields({
				row: rowOf(id),
				you,
				youKind: you ? myKind() : undefined,
				host: you ? !host : !!id && id === host,
				plugin: !!roles,
				role: roleOf(id, you),
				device: you ? myDevice(inVR) : facts[id]?.device,
				inVRNow: you ? inVR : !!hands[id]?.active,
				at: you ? (priv ? { private: true } : sc?.myScene()) : scenes[id],
				elsewhere: you || !sc ? '' : sc.elsewhereThan(scenes, mine, id, host),
				playing: you ? get(playingNow) : modes[id] === 'playing',
				holding: you ? /** @type {string[]} */ (get(selectedObjects) ?? []) : held.get(id) ?? [],
				nameOf
			})
		);
		if (!you && u.kind === 'agent' && id) Object.assign(u, agentFields(agentStatusOf(get(agentChatState), id)));
	}
}

/** 85b S6: the smaller side of the headset's bounded play area (bounded-floor only), else null @param {any} renderer */
function xrRoomSide(renderer) {
	const pts = renderer?.xr?.getReferenceSpace?.()?.boundsGeometry;
	if (!pts || pts.length < 3) return null;
	const xs = [...pts].map((p) => p.x);
	const zs = [...pts].map((p) => p.z);
	return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
}

/** 85b S8: this tab's two controllers / hands in the headset (WORLD), by handedness @param {any} renderer */
function myHands(renderer) {
	const sources = renderer?.xr?.getSession?.()?.inputSources;
	if (!sources) return null;
	/** @type {{left?: number[], right?: number[]}} */
	const out = {};
	[...sources].forEach((src, i) => {
		if (src.handedness !== 'left' && src.handedness !== 'right') return;
		const grip = renderer.xr.getControllerGrip?.(i);
		if (!grip) return;
		grip.updateWorldMatrix?.(true, false);
		out[/** @type {'left' | 'right'} */ (src.handedness)] = new THREE.Vector3().setFromMatrixPosition(grip.matrixWorld).toArray();
	});
	return out.left || out.right ? out : null;
}

/**
 * 85b S6: one person's body numbers (eye, hip, reach …) for body-scale units — `who` as personWorldPosition.
 * @param {string} who @returns {ReturnType<typeof bodyFrom>}
 */
export function bodyOf(who) {
	const r = whereAreUsers();
	if ('error' in r) return bodyFrom(null);
	const me = /** @type {any} */ (get(peers))?.peer?.id ?? null;
	const want = String(who).toLowerCase();
	const u = r.users.find((x) => (who === 'me' ? x.you : x.id === who || (x.name && String(x.name).toLowerCase() === want) || (me && who === me && x.you)));
	return u?.body ?? bodyFrom(null);
}

/**
 * 85b S4: one person's WORLD eye position — `me` (this tab: its camera, the headset in VR), or a peer by id or
 * by name (case-insensitive). Null when that person has no live pose.
 * @param {string} who 'me' | a peer id | a name @returns {{id: string | null, position: THREE.Vector3} | null}
 */
export function personWorldPosition(who) {
	const link = /** @type {any} */ (get(peers));
	const me = link?.peer?.id ?? null;
	if (who === 'me' || (me && who === me)) {
		const renderer = /** @type {any} */ (get(globalRenderer));
		const cam = renderer?.xr?.isPresenting ? renderer.xr.getCamera?.() : get(globalCamera);
		if (!cam) return null;
		cam.updateWorldMatrix?.(true, false);
		return { id: me, position: new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld) };
	}
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return null;
	let root = group;
	while (root.parent) root = root.parent;
	const ids = link?.openedPeers ? [...link.openedPeers].map(String) : [];
	const want = String(who).toLowerCase();
	const id = ids.find((p) => p === who) ?? ids.find((p) => nameOf(p).toLowerCase() === want);
	const m = id ? root.getObjectByName(id) : null;
	if (!m) return null;
	m.updateWorldMatrix(true, false);
	const position = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld);
	return position.y >= NO_POSE_Y ? null : { id: id ?? null, position };
}

/**
 * 85b S5: the people in a HEADSET right now — this tab when it presents, every peer whose `vrhands` stream is
 * active — with their head and the floor under them (WORLD). What the comfort radius protects.
 * @returns {{id: string | null, name: string, head: THREE.Vector3, feet: number | null}[]}
 */
export function headsetPeople() {
	const out = [];
	const link = /** @type {any} */ (get(peers));
	const me = link?.peer?.id ?? null;
	const renderer = /** @type {any} */ (get(globalRenderer));
	if (renderer?.xr?.isPresenting) {
		const cam = renderer.xr.getCamera?.();
		if (cam) {
			cam.updateWorldMatrix?.(true, false);
			const f = localFeet();
			out.push({ id: me, name: nameOf(me ?? ''), head: new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld), feet: Number.isFinite(f) ? /** @type {number} */ (f) : null });
		}
	}
	const hands = /** @type {Record<string, any>} */ (get(peerHands) ?? {});
	const group = /** @type {any} */ (get(objectsGroup));
	let root = group;
	while (root?.parent) root = root.parent;
	for (const id of link?.openedPeers ? [...link.openedPeers].map(String) : []) {
		if (!hands[id]?.active) continue;
		const m = root?.getObjectByName(id);
		if (!m) continue;
		m.updateWorldMatrix(true, false);
		const head = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld);
		if (head.y >= NO_POSE_Y) continue;
		out.push({ id, name: nameOf(id), head, feet: Number.isFinite(m.userData?.feet) ? m.userData.feet : null });
	}
	return out;
}

/**
 * 85b S7: one person's status {users: true} row (build frame) — 'me', a peer id or a name; null = no live pose.
 * @param {string} who @returns {any | null}
 */
export function personRow(who) {
	const r = whereAreUsers();
	if ('error' in r) return null;
	const want = String(who).toLowerCase();
	const u = r.users.find((x) => (who === 'me' ? x.you : x.id === who || (x.name && String(x.name).toLowerCase() === want)));
	return u?.position ? u : null;
}

/**
 * 110 (agent context): each person's selection and newest ping, for the LOCAL agent's status().peers (it has no
 * status {users: true}): "this", "these five", "that wall" resolve to uuids. Read-only; never throws.
 * @returns {(peerId: string) => ReturnType<typeof contextFields> | {}}
 */
export function peerContext() {
	try {
		const group = /** @type {any} */ (get(objectsGroup));
		if (!group) return () => ({});
		const table = /** @type {any[]} */ (get(lockedObjects)) ?? [];
		const held = holdersByPeer(
			table.filter((r) => Array.isArray(r)).map((r) => String(r[1])),
			(uuid) => holderOf(table, uuid, myClaim(uuid))
		);
		const log = recentPings();
		const now = Date.now();
		/** @param {string} uuid */
		const nameOf = (uuid) => {
			const o = group.getObjectByProperty('uuid', uuid);
			return o ? String(o.name || '') : null;
		};
		return (peerId) => {
			const rec = newestPingOf(log, peerId);
			let ping = null;
			if (rec) {
				try {
					ping = { ...describePing(rec, group, now), at: rec.time };
				} catch {
					ping = { id: rec.id, at: rec.time, secondsAgo: Math.round((now - rec.time) / 100) / 10 };
				}
			}
			return contextFields({ uuids: held.get(peerId) ?? [], nameOf, ping });
		};
	} catch {
		return () => ({});
	}
}
