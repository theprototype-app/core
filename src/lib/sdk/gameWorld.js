// Module SDK — 61-nav (roadmap 61 G1/G5/G7/G10): what a navigation module needs from the live scene
// and the editor chrome, as small additive reads + two registries. One slice of the api object
// makeApi() assembles (sdk/index.js, the ONE table). Logged in the modules repo's devx/ requests.
//
//   paths.of(uuid) / paths.list()   78's Path object, through its ONE read api (path/pathRuntime.js
//                                   pathOf, F9): a Patrol node never keeps a fourth list of points.
//   paths.create({points, closed})  a new Path through 78's own createPath (one replicated undo step).
//   colliderGeometry(opts)          the STATIC colliders + terrain as world triangles (a navmesh bake's
//                                   input), plus the MOVING solids (dynamic bodies, flow-animated
//                                   objects) a bake must treat as temporary obstacles, and a cheap
//                                   signature so a module can rebake on edit (debounced) only.
//   players()                       every player's place: this peer's camera + every open peer's
//                                   avatar (the kit's nearestPlayer rule, kit/entityApp.js).
//   isAuthority()                   the kit authority (physics initiator, else the lowest peer id) —
//                                   the one peer that steps a shared simulation (kit/runtime.js).
//   isExport()                      an exported game (debug views must never draw there).
//   registerViewToggle(spec)        a row in the viewport menu's View submenu (LOCAL state).
//   registerObjectAction(spec)      a row in the object menu + a UI-less `apply` for the agent tools.
//   registerAddItem(spec)           a row in the Add menu (module group): place(point) makes the object.
//   registerRecipeMaker(spec)       objects from a text recipe: the agent's create_part / set_geometry {recipe}.
//   registerObjectControls(spec)    sliders / toggles / buttons for one object in Inspector > Model + viewport drag handles.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, globalScene, globalCamera } from '../../stores/sceneStore';
import { peers, peerPlayModes } from '../../stores/appStore';
import { pathOf, pathObjectsIn } from '../path/pathRuntime.js';
import { exportMode } from '../export/exportBoot.js';
import { addViewToggle, addObjectAction, addAddItem, addRecipeMaker, addObjectControls } from '../moduleWorldItems.js';

/** `api.colliderGeometry` — the reader lives in a lazy chunk (gameWorldColliders.js)
 * @param {{exclude?: string[], maxTriangles?: number, signatureOnly?: boolean}} [opts] */
async function colliderGeometry(opts) {
	return (await import('./gameWorldColliders.js')).colliderGeometry(opts);
}

/** every player's place in WORLD space: this peer's camera + each open peer's avatar. `playing` (other peers):
 * core's presence says it is in Play (the `playmode` message) — a module's own heartbeat may not reach this
 * peer (a viewer's module messages are refused by the roles gate), presence does.
 * @returns {{id: string, pos: number[], me: boolean, playing?: boolean}[]} */
function players() {
	/** @type {{id: string, pos: number[], me: boolean, playing?: boolean}[]} */
	const out = [];
	const p = /** @type {any} */ (get(peers));
	const myId = p?.peer?.id ?? '';
	const cam = /** @type {any} */ (get(globalCamera));
	if (cam?.getWorldPosition)
		out.push({
			id: myId || 'me',
			pos: cam.getWorldPosition(new THREE.Vector3()).toArray(),
			me: true
		});
	const scene = /** @type {any} */ (get(globalScene));
	const modes = /** @type {Record<string, string>} */ (get(peerPlayModes));
	for (const id of p?.openedPeers ?? []) {
		const avatar = scene?.getObjectByName(String(id));
		if (avatar?.getWorldPosition)
			out.push({
				id: String(id),
				pos: avatar.getWorldPosition(new THREE.Vector3()).toArray(),
				me: false,
				playing: modes?.[String(id)] === 'playing'
			});
	}
	return out;
}

/** @param {import('./context.js').SdkContext} ctx */
export function sdkGameWorld(ctx) {
	const { moduleId, moduleName, onDispose } = ctx;
	return {
		/** 61-nav: 78's Path objects, read through pathOf (F9) — `{uuid, name, points: [{pos (WORLD), …extras}], closed, mode,
		 * speed, length, period, poseAt(t, {start, offset}), eventsBetween(a, b, o)}` or null. */
		paths: Object.freeze({
			/** @param {string} uuid */
			of: (uuid) => pathOf(get(objectsGroup), String(uuid ?? '')),
			/** every Path object: `[{uuid, name}]` (a sheet's picker) */
			list: () =>
				pathObjectsIn(get(objectsGroup)).map((o) => ({ uuid: o.uuid, name: o.name || 'Path' })),
			/**
			 * A new Path object through 78's own `createPath` (the replicated `/create Path` + one spline
			 * edit, ONE undo step): `points` are WORLD `[x, y, z]` (2..200).
			 * @param {{points: number[][], closed?: boolean, name?: string}} spec
			 * @returns {Promise<string | null>} the new path's uuid
			 */
			async create(spec) {
				const { createPath } = await import('../path/pathActions.js');
				const points = (Array.isArray(spec?.points) ? spec.points : [])
					.slice(0, 200)
					.map((p) => [+p?.[0] || 0, +p?.[1] || 0, +p?.[2] || 0]);
				if (points.length < 2) return null;
				const r = /** @type {any} */ (
					createPath({
						points,
						closed: !!spec?.closed,
						name: spec?.name ? String(spec.name).slice(0, 60) : undefined
					})
				);
				return r?.object?.uuid ?? null;
			}
		}),
		colliderGeometry,
		players,
		/** an exported game (the play-only runtime)? Debug views never draw there. */
		isExport() {
			return !!exportMode;
		},
		/**
		 * A row in the viewport menu's View submenu. LOCAL: `get()` says whether it is on for this
		 * viewer, `set(on)` changes it; core never stores it. Re-registering the same id replaces it.
		 * @param {{id: string, label: string, tooltip?: string, get: () => boolean, set: (on: boolean) => void}} spec
		 * @returns {string} the namespaced key
		 */
		registerViewToggle(spec) {
			const id = String(spec?.id ?? 'toggle');
			const key = 'mod-' + moduleId + '-' + id;
			const off = addViewToggle({
				key,
				moduleId,
				id,
				label: String(spec?.label ?? id).slice(0, 60),
				tooltip: spec?.tooltip ? String(spec.tooltip).slice(0, 200) : '',
				get: () => {
					try {
						return !!spec.get();
					} catch {
						return false;
					}
				},
				set: (on) => spec.set(!!on)
			});
			onDispose(off, 'viewToggle', { key: 'viewToggle:' + key });
			return key;
		},
		/**
		 * A row in the object menu ("Make this an enemy…"): `open(uuid)` is the person's door (your
		 * sheet), `apply(uuid, spec)` the same recipe without UI (the agent tools call it), `when(uuid)`
		 * hides the row for objects it does not fit. The key is `<moduleId>:<id>`. `where`: 'menu'
		 * (default), 'inspector' (a button in the Inspector's Model section of a fitting object) or 'both'.
		 * @param {{id: string, label: string, icon?: string, tooltip?: string, when?: (uuid: string) => boolean,
		 *   open: (uuid: string) => void, apply?: (uuid: string, spec: any) => any, where?: 'menu' | 'inspector' | 'both'}} spec
		 * @returns {string}
		 */
		registerObjectAction(spec) {
			const id = String(spec?.id ?? 'action');
			const key = moduleId + ':' + id;
			const off = addObjectAction({
				key,
				moduleId,
				id,
				label: String(spec?.label ?? id).slice(0, 60),
				icon: spec?.icon ? String(spec.icon) : 'box',
				tooltip: spec?.tooltip ? String(spec.tooltip).slice(0, 200) : '',
				when: typeof spec?.when === 'function' ? spec.when : undefined,
				open: spec.open,
				apply: typeof spec?.apply === 'function' ? spec.apply : undefined,
				where: spec?.where === 'inspector' || spec?.where === 'both' ? spec.where : 'menu'
			});
			onDispose(off, 'objectAction', { key: 'objectAction:' + key });
			return key;
		},
		/**
		 * A row in the Add menu (the viewport's Add ▸ and the Add search box), under `group` (default
		 * the module's name): `place(point)` makes the object; `point` is where the menu was opened
		 * ([x, y, z]) or null. The key is `<moduleId>:<id>`.
		 * @param {{id: string, label: string, group?: string, tooltip?: string, place: (point: number[] | null) => any}} spec
		 * @returns {string}
		 */
		registerAddItem(spec) {
			if (typeof spec?.place !== 'function') throw new Error('registerAddItem: place(point) is required');
			const id = String(spec?.id ?? 'item');
			const key = moduleId + ':' + id;
			const off = addAddItem({
				key,
				moduleId,
				id,
				group: String(spec?.group ?? moduleName ?? moduleId).slice(0, 60),
				label: String(spec?.label ?? id).slice(0, 60),
				tooltip: spec?.tooltip ? String(spec.tooltip).slice(0, 200) : '',
				place: (point) => spec.place(Array.isArray(point) ? point.slice(0, 3).map(Number) : null)
			});
			onDispose(off, 'addItem', { key: 'addItem:' + key });
			return key;
		},
		/**
		 * Objects made from a text recipe. The agent's create_part calls `create({recipe, name?,
		 * position?, template?})`; set_geometry {uuid, recipe} or {uuid, parametric: 'convert' |
		 * 'restore'} on an object THIS module stamped (api.placeModel {data}) calls `edit(uuid, spec)`.
		 * Both answer {uuid?, status?} or {error}. One per module.
		 * @param {{create: (spec: any) => Promise<any>, edit: (uuid: string, spec: any) => Promise<any>}} spec
		 */
		registerRecipeMaker(spec) {
			if (typeof spec?.create !== 'function' || typeof spec?.edit !== 'function')
				throw new Error('registerRecipeMaker: create(spec) and edit(uuid, spec) are required');
			const off = addRecipeMaker({
				moduleId,
				label: String(moduleName ?? moduleId).slice(0, 60),
				create: (s) => spec.create(s),
				edit: (uuid, s) => spec.edit(uuid, s)
			});
			onDispose(off, 'recipeMaker', { key: 'recipeMaker:' + moduleId });
		},
		/**
		 * Controls for objects `when` accepts, shown in the Inspector's Model section: `rows(uuid)` gives
		 * [{key, kind: 'range' | 'toggle' | 'button', label, group?, min?, max?, step?, value?, icon?, tooltip?}]
		 * (read on every render, at most 64). `preview(uuid, key, value)` runs while a slider or handle
		 * moves (show it LOCALLY), `commit(uuid, key, value)` once on release (your replicated, undoable
		 * write; a button commits true). `handles(uuid)` gives viewport drag points for range rows:
		 * [{key, origin: [x, y, z], dir: [x, y, z], perUnit?}] in the object's local space (at most 16),
		 * shown while the person turns Handles on. The key is `<moduleId>:<id>`.
		 * @param {{id?: string, label?: string, when?: (uuid: string) => boolean, rows: (uuid: string) => any[],
		 *   preview?: (uuid: string, key: string, value: any) => any, commit: (uuid: string, key: string, value: any) => any,
		 *   handles?: (uuid: string) => any[]}} spec
		 * @returns {string}
		 */
		registerObjectControls(spec) {
			if (typeof spec?.rows !== 'function' || typeof spec?.commit !== 'function')
				throw new Error('registerObjectControls: rows(uuid) and commit(uuid, key, value) are required');
			const id = String(spec?.id ?? 'controls');
			const key = moduleId + ':' + id;
			const off = addObjectControls({
				key,
				moduleId,
				id,
				label: String(spec?.label ?? moduleName ?? moduleId).slice(0, 60),
				when: typeof spec?.when === 'function' ? spec.when : undefined,
				rows: spec.rows,
				preview: typeof spec?.preview === 'function' ? spec.preview : undefined,
				commit: spec.commit,
				handles: typeof spec?.handles === 'function' ? spec.handles : undefined
			});
			onDispose(off, 'objectControls', { key: 'objectControls:' + key });
			return key;
		}
	};
}

/** 34 R6 (T2): what each member does to the module's lifecycle (sdk/lifecycle.js SURFACE_KINDS). */
sdkGameWorld.surface = {
	'paths.of': 'read',
	'paths.list': 'read',
	'paths.create': 'content',
	colliderGeometry: 'read',
	players: 'read',
	isExport: 'read',
	registerViewToggle: 'registers',
	registerObjectAction: 'registers',
	registerAddItem: 'registers',
	registerRecipeMaker: 'registers',
	registerObjectControls: 'registers'
};
