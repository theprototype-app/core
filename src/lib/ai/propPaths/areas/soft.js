// Cloth and ropes by path (`cloth.*`, `rope.*`), Inspector, Cloth / Rope. One write is one setSoft: the Inspector's own
// path (one undo step, one `objectparams`). create_objects makes ready ones (Flag, Curtain, Rope, Chain ...).
import { registerArea } from '../core.js';
import { loadSoft } from '$lib/softbody/softProps.js';
import { setSoft } from '$lib/softbody/softSet.js';
import { clothOf, FABRICS, PIN_MODES } from '$lib/softbody/clothCore.js';
import { tearOf, SEAMS } from '$lib/softbody/tearCore.js';
import { ropeOf, ROPE_STYLES, MAX_ROPE_LENGTH } from '$lib/softbody/ropeCore.js';
import { objectsGroup } from '../../../../stores/sceneStore';
import { get } from 'svelte/store';

const find = (/** @type {string} */ uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;
const canBe = (/** @type {any} */ o) => !!o?.isMesh && !o.isSkinnedMesh && !o.userData?.splat && !o.userData?.sprite;

registerArea({
	id: 'cloth',
	label: 'Cloth',
	target: 'object',
	applies: (o) => canBe(o) && !o.userData.rope,
	notHere: () => 'cloth is made of a plain mesh (a Plane is best), or create_objects primitive "Flag", "Curtain", "Tablecloth" ...',
	fields() {
		const c = (/** @type {any} */ o) => clothOf(o?.userData?.cloth ?? {});
		const t = (/** @type {any} */ o) => c(o)?.tear ?? null;
		const n = (/** @type {string} */ key, /** @type {string} */ label, /** @type {number} */ max, note = '', min = 0) => ({ key, label, type: /** @type {const} */ ('number'), min, max, step: 0.01, note, get: (/** @type {any} */ o) => /** @type {any} */ (c(o))[key] });
		return [
			{ key: 'on', label: 'Move as cloth', type: 'bool', note: 'true makes this mesh cloth; writing any other cloth field does too', get: (o) => !!o?.userData?.cloth },
			{ key: 'fabric', label: 'Fabric', type: 'enum', options: Object.keys(FABRICS), note: 'brings its own weight, stretch, stiff, damp and wind', get: (o) => c(o)?.fabric },
			{ key: 'pin', label: 'Held by', type: 'enum', options: [...PIN_MODES], note: 'none = it falls and lies on things', get: (o) => c(o)?.pin },
			{ key: 'to', label: 'Fastened to', type: 'string', maxLength: 64, note: 'uuid of the object that carries it (a cape on a figure), "" = its own place; it keeps the place it has now', get: (o) => c(o)?.to?.uuid ?? '' },
			{ key: 'bone', label: 'Bone', type: 'string', maxLength: 128, note: 'a bone of that object by name', get: (o) => c(o)?.to?.bone ?? '' },
			n('gather', 'Gathered', 0.7, 'a pinned edge drawn together in folds, as a curtain'),
			n('wind', 'Catches wind', 3, 'times the scene wind (set_look sky wind)'),
			n('stiff', 'Stiffness', 1),
			n('stretch', 'Stretch', 1),
			n('weight', 'Weight', 5, 'kg per square metre', 0.02),
			n('damp', 'Damping', 1),
			{ key: 'detail', label: 'Detail', type: 'int', min: 1, max: 3, get: (o) => c(o)?.detail },
			{ key: 'collide', label: 'Lies on things and people', type: 'bool', get: (o) => c(o)?.collide },
			{ key: 'self', label: 'Folds touch each other', type: 'bool', note: 'slower; left out where its cells are under 3 cm (a small cloth)', get: (o) => c(o)?.self },
			{ key: 'tear', label: 'Tears', type: 'bool', note: 'while the game runs, when pulled or hit too hard; whole again when it stops. false = never, and mends tearWorn', get: (o) => t(o)?.on === true },
			{ key: 'tearStrength', label: 'Strength', type: 'number', min: 0, max: 1, step: 0.01, note: '0.5 = as the fabric is', get: (o) => t(o)?.strength ?? 0.5 },
			{ key: 'tearSeam', label: 'Weak seam', type: 'enum', options: SEAMS.filter((s) => s !== 'lines'), note: 'where it gives first', get: (o) => t(o)?.seam ?? 'none' },
			{ key: 'tearBlade', label: 'Cut by', type: 'string', maxLength: 64, note: 'uuid of the object whose longest edge cuts it as it passes through, "" = none', get: (o) => t(o)?.blades[0] ?? '' },
			{ key: 'tearWorn', label: 'Torn already', type: 'number', min: 0, max: 1, step: 0.01, note: 'rags and holes it is made with, in the editor too', get: (o) => t(o)?.worn ?? 0 },
			{ key: 'tearFray', label: 'Loose threads', type: 'number', min: 0, max: 1, step: 0.01, get: (o) => t(o)?.fray ?? 0.5 }
		];
	},
	async write(o, patch) {
		const { on, to, bone, tear, tearStrength, tearSeam, tearBlade, tearWorn, tearFray, ...rest } = patch;
		if (on === false) {
			await setSoft(o.uuid, 'cloth', null);
			return Object.keys(patch).length > 1 ? { errors: ['cloth: on false turns it off; the other fields were not set'] } : {};
		}
		/** @type {any} */
		const next = { .../** @type {any} */ (rest.fabric ? /** @type {any} */ (FABRICS)[rest.fabric] : {}), ...rest };
		/** @type {string[]} */
		const errors = [];
		if (to !== undefined || bone !== undefined) {
			const { fastenTo } = await loadSoft();
			const uuid = to ?? o.userData.cloth?.to?.uuid ?? '';
			const at = uuid && uuid !== o.uuid ? fastenTo(o, uuid, bone ?? '') : null;
			if (uuid && !at) errors.push(find(uuid) ? 'cloth.bone: no bone "' + String(bone).slice(0, 60) + '" on that object' : 'cloth.to: no such object');
			else next.to = at;
		}
		/** @type {any} */
		const torn = Object.fromEntries(Object.entries({ on: tear, strength: tearStrength, seam: tearSeam, worn: tearWorn, fray: tearFray }).filter(([, v]) => v !== undefined));
		if (tearBlade !== undefined) {
			if (tearBlade && (tearBlade === o.uuid || !find(tearBlade))) errors.push('cloth.tearBlade: no such object');
			else torn.blades = tearBlade ? [tearBlade] : [];
		}
		if (tear === false) next.tear = tearWorn > 0 ? { ...torn } : null;
		else if (Object.keys(torn).length) {
			// asking how it tears asks for it to tear; damage alone does not
			const had = tearOf(o.userData.cloth?.tear);
			const how = tear ?? (['strength', 'seam', 'blades'].some((k) => k in torn) || had?.on === true);
			next.tear = { ...had, ...torn, on: how };
		}
		if (next.pin && next.pin !== 'points') next.points = []; // the single points of before let go
		if (!Object.keys(next).length && errors.length) return { errors };
		if (!(await setSoft(o.uuid, 'cloth', next))) errors.push('cloth: this object cannot be cloth');
		return { errors };
	}
});

registerArea({
	id: 'rope',
	label: 'Rope',
	target: 'object',
	applies: (o) => canBe(o) && !!o.userData.rope,
	notHere: () => 'this object is not a rope (create_objects primitive "Rope", "Chain" or "Cable" makes one)',
	fields() {
		const r = (/** @type {any} */ o) => ropeOf(o?.userData?.rope);
		const end = (/** @type {any} */ e) => (!e ? 'loose' : (e.uuid ?? 'here'));
		return [
			{ key: 'style', label: 'Kind', type: 'enum', options: [...ROPE_STYLES], get: (o) => r(o)?.style },
			{ key: 'start', label: 'Start', type: 'string', maxLength: 64, note: 'uuid of what it is tied to, or "here"', get: (o) => end(r(o)?.a) },
			{ key: 'end', label: 'End', type: 'string', maxLength: 64, note: 'uuid of what it is tied to, "here" or "loose"', get: (o) => end(r(o)?.b) },
			{ key: 'startAt', label: 'Start place', type: 'vector3', note: 'in the space of what it is tied to (of the rope itself with "here")', get: (o) => r(o)?.a.at },
			{ key: 'endAt', label: 'End place', type: 'vector3', note: 'as startAt, for the end', get: (o) => r(o)?.b?.at ?? null },
			{ key: 'length', label: 'Length', type: 'number', min: 0.05, max: MAX_ROPE_LENGTH, step: 0.05, unit: 'm', note: 'longer than the way between its ends = it sags', get: (o) => r(o)?.length },
			{ key: 'radius', label: 'Thickness', type: 'number', min: 0.002, max: 1, step: 0.001, unit: 'm', get: (o) => r(o)?.radius },
			{ key: 'still', label: 'Never swings', type: 'bool', note: 'a cable that costs nothing', get: (o) => r(o)?.still },
			{ key: 'load', label: 'Holds weight', type: 'bool', note: 'while the simulation runs; needs both ends', get: (o) => r(o)?.load },
			{ key: 'wind', label: 'Catches wind', type: 'number', min: 0, max: 3, step: 0.05, get: (o) => r(o)?.wind },
			{ key: 'collide', label: 'Lies on things', type: 'bool', get: (o) => r(o)?.collide }
		];
	},
	async write(o, patch) {
		const { start, end, startAt, endAt, ...next } = patch;
		const { placeEnd } = await loadSoft();
		/** @type {string[]} */
		const errors = [];
		for (const [side, to, at] of /** @type {['a' | 'b', any, any][]} */ ([['a', start, startAt], ['b', end, endAt]])) {
			const name = side === 'a' ? 'start' : 'end';
			let e = ropeOf(o.userData.rope)?.[side] ?? null;
			if (to !== undefined) {
				if (side === 'a' && to === 'loose') errors.push('rope.start: only the end can hang loose');
				else if (to !== 'loose' && to !== 'here' && (to === o.uuid || !find(to))) errors.push('rope.' + name + ': no such object (a uuid, "here"' + (side === 'b' ? ' or "loose")' : ')'));
				else e = placeEnd(o, side, to);
			}
			if (at && Array.isArray(at)) e = { ...(e ?? {}), at: [...at] };
			if (to !== undefined || at !== undefined) next[side] = e;
		}
		if (Object.keys(next).length && !(await setSoft(o.uuid, 'rope', next))) errors.push('rope: this rope cannot be changed here');
		return { errors };
	}
});
