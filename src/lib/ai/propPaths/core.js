// Roadmap 107 part 2, row I1 (lanes 107b-props + 107b-scene) — PROPERTY PATHS, THE PURE HALF.
//
// "Describe this object" (list_scene {describe}) answers every field an area holds with its label, type, value,
// range and choices; "set by path" (update_objects {updates: [{uuid, set: {"light.angle": 30}}]}) writes one or
// many. The dispatcher is a FIXED TABLE OF AREAS (registerArea), never a free walk over an object: a path that is
// not in an area's own field list does not exist, so no path can reach a Settings page, an account value, the
// person's view preferences or anything else on the never-touch list. Every write goes through the area's own
// setter (the Inspector's), so it is the same wire message as the hand edit and an older peer applies it.
//
// THE GRAMMAR (shared with 107b-scene, ~/.code/handovers/QUESTIONS-107b-props.md Q1):
//   target = an object uuid · "scene" · "joint:<id>"         (parseTarget)
//   path   = <area> | <area>.<field>[.<sub>…] | <area>[n].<field>   (splitPath; [n] = a numbered slot, reserved)
//   value  = number | integer | true/false | an option | "#rrggbb" | [x, y, z] | text | [words]   (checkValue)
// A nested object in `set` is the same as its dotted paths: {light: {angle: 30}} = {"light.angle": 30}.
// A wrong path, type or range refuses THAT path with the reason and the rest still apply (update_objects' rule).
//
// Imports nothing: unit-tested on its own (tests/unit/propPaths.test.js).

/** @typedef {'number'|'int'|'bool'|'enum'|'color'|'vector3'|'string'|'list'} FieldType */

/**
 * One field of an area, as the describe answer lists it and the write checks it.
 * @typedef {object} FieldDef
 * @property {string} key the path inside the area ('' = the area's own value: path "tags")
 * @property {string} label the Inspector's words
 * @property {FieldType} type
 * @property {number} [min] @property {number} [max] @property {number} [step]
 * @property {string} [unit] 'm', 'deg', 'px' …
 * @property {(string|number)[]} [options] enum choices; for 'list', the words it may hold (absent = any)
 * @property {number} [maxLength] string / list item length; @property {number} [maxItems] list length
 * @property {boolean} [nullable] null is a value ("back to the scene's value", "no layer")
 * @property {boolean|string} [readOnly] listed, never written (a string = why, or which tool writes it)
 * @property {boolean} [writeOnly] written, never read (an action such as tags.add)
 * @property {string} [note] one short line the agent needs (when it applies, what null means)
 * @property {(o: any) => any} [get] the current value, in the field's own unit
 */

/**
 * One area: a group of fields that live together and are written through ONE setter.
 * @typedef {object} AreaDef
 * @property {string} id the path's first word
 * @property {string} label the Inspector section it mirrors
 * @property {'object'|'scene'|'joint'} target what it is addressed on
 * @property {(o: any) => boolean} applies does this target have the area
 * @property {(o: any) => FieldDef[]} fields its fields on this target (only the ones this target has)
 * @property {(o: any, patch: Record<string, any>, ctx: any) => (WriteResult | Promise<WriteResult>)} [write]
 *   apply the checked values (keyed by field key) through the area's own setter
 * @property {(o: any) => string} [notHere] why the area is absent on this target ("a Mesh has no light")
 */

/** @typedef {{errors?: string[], notes?: string[]} & Record<string, any>} WriteResult  any other key goes into the update's row */

/** keyed `<target>:<id>`: the scene's `physics` and an object's `physics` are two areas @type {Map<string, AreaDef>} */
const AREAS = new Map();

/** add an area to the table (its module calls this once) @param {AreaDef} area */
export function registerArea(area) {
	if (!area?.id || !/^[a-z][a-zA-Z0-9]*$/.test(area.id)) throw new Error('propPaths: an area id is one lower camelCase word');
	if (!['object', 'scene', 'joint'].includes(area.target)) throw new Error('propPaths: an area\'s target is object, scene or joint');
	const key = area.target + ':' + area.id;
	if (AREAS.has(key) && AREAS.get(key) !== area) throw new Error('propPaths: area "' + key + '" is registered twice');
	AREAS.set(key, area);
}

/** every registered area for one target kind, in registration order @param {'object'|'scene'|'joint'} kind */
export function areasOf(kind) {
	return [...AREAS.values()].filter((a) => a.target === kind);
}

/** @param {'object'|'scene'|'joint'} kind @param {string} id */
export const areaById = (kind, id) => AREAS.get(kind + ':' + id) ?? null;

/**
 * How a reserved target is found: 107b-scene registers 'scene' and 'joint' (an object target is the scene's own
 * object by uuid, resolved by the dispatcher). `resolve` answers the thing the areas read, a display name, and why
 * it cannot be written now (a lock, a running simulation), or an error.
 * @typedef {{resolve: (parsed: any) => ({target: any, name: string, refusal?: string | null} | {error: string})}} TargetDef
 */
/** @type {Map<string, TargetDef>} */
const TARGETS = new Map();

/** @param {'scene'|'joint'} kind @param {TargetDef} def */
export function registerTarget(kind, def) {
	TARGETS.set(kind, def);
}

/** @param {string} kind */
export const targetDef = (kind) => TARGETS.get(kind) ?? null;

/** test seam: forget every area and target @internal */
export function _resetAreas() {
	AREAS.clear();
	TARGETS.clear();
}

// ---- the grammar ---------------------------------------------------------------------------------

/**
 * What a target string names.
 * @param {any} raw @returns {{kind: 'object', ref: string} | {kind: 'scene'} | {kind: 'joint', id: string} | {error: string}}
 */
export function parseTarget(raw) {
	if (typeof raw !== 'string' || !raw.trim()) return { error: 'a target: an object uuid, "scene" or "joint:<id>"' };
	const t = raw.trim();
	if (t === 'scene') return { kind: 'scene' };
	if (t.startsWith('joint:')) {
		const id = t.slice(6).trim();
		return id ? { kind: 'joint', id } : { error: 'joint:<id> needs the joint id (list_scene lists the joints)' };
	}
	return { kind: 'object', ref: t };
}

/**
 * A path into {area, key, slot}. `light.shadow.bias` → {area: 'light', key: 'shadow.bias'}; `tags` → key '';
 * `material[1].roughness` → slot 1.
 * @param {any} path @returns {{area: string, key: string, slot: number | null} | {error: string}}
 */
export function splitPath(path) {
	if (typeof path !== 'string' || !path.trim() || path.length > 160) return { error: 'a path like "light.angle"' };
	const m = /^([a-z][a-zA-Z0-9]*)(?:\[(\d{1,3})\])?(?:\.(.+))?$/.exec(path.trim());
	if (!m) return { error: '"' + path.slice(0, 60) + '": a path is area.field, like "light.angle" or "physics.lock.rx"' };
	const key = m[3] ?? '';
	if (key && !/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(key)) return { error: '"' + path.slice(0, 60) + '": a path is area.field, like "light.angle"' };
	return { area: m[1], key, slot: m[2] !== undefined ? Number(m[2]) : null };
}

/** @param {any} v */
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * `set` as [path, value] pairs: a nested object is its dotted paths ({light: {angle: 30}} = "light.angle").
 * No field takes an object, so an object is always a level of the path. At most 64 paths per target.
 * @param {any} set @returns {{pairs: [string, any][], error?: string}}
 */
export function flattenSet(set) {
	/** @type {[string, any][]} */
	const pairs = [];
	if (!isPlain(set)) return { pairs, error: 'set: an object of paths and values, like {"light.angle": 30, "physics.lock.rx": true}' };
	/** @param {string} prefix @param {any} obj @param {number} depth */
	const walk = (prefix, obj, depth) => {
		for (const [k, v] of Object.entries(obj)) {
			const path = prefix ? prefix + '.' + k : k;
			if (isPlain(v) && depth < 4) walk(path, v, depth + 1);
			else pairs.push([path, v]);
		}
	};
	walk('', set, 0);
	if (pairs.length > 64) return { pairs: [], error: 'set: at most 64 paths in one update (this one has ' + pairs.length + ')' };
	return { pairs };
}

/** "#rgb" / "#rrggbb" (with or without #) → "#rrggbb", else null @param {any} v */
export function hexOf(v) {
	if (typeof v !== 'string') return null;
	const s = v.trim().replace(/^#/, '').toLowerCase();
	if (/^[0-9a-f]{6}$/.test(s)) return '#' + s;
	if (/^[0-9a-f]{3}$/.test(s)) return '#' + s.split('').map((c) => c + c).join('');
	return null;
}

/** the range in words: "0 to 1 m" @param {FieldDef} f */
const rangeWords = (f) => (f.min !== undefined && f.max !== undefined ? f.min + ' to ' + f.max : f.min !== undefined ? 'at least ' + f.min : 'at most ' + f.max) + (f.unit ? ' ' + f.unit : '');

/**
 * Check one value against its field: the value to write, or why not. Out of range is REFUSED (never clamped),
 * so the answer never says one number while the scene holds another.
 * @param {FieldDef} f @param {any} value @returns {{value: any} | {error: string}}
 */
export function checkValue(f, value) {
	if (f.readOnly) return { error: 'read-only' + (typeof f.readOnly === 'string' ? ' (' + f.readOnly + ')' : '') };
	if (value === null) return f.nullable ? { value: null } : { error: 'cannot be null' };
	switch (f.type) {
		case 'number':
		case 'int': {
			const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
			if (typeof n !== 'number' || !Number.isFinite(n)) return { error: 'takes a number' };
			if (f.type === 'int' && !Number.isInteger(n)) return { error: 'takes a whole number' };
			if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) return { error: rangeWords(f) };
			return { value: n };
		}
		case 'bool':
			return typeof value === 'boolean' ? { value } : { error: 'takes true or false' };
		case 'enum': {
			const options = f.options ?? [];
			const hit = options.find((o) => String(o).toLowerCase() === String(value).toLowerCase());
			return hit !== undefined && (typeof value === 'string' || typeof value === 'number') ? { value: hit } : { error: 'one of ' + options.join(', ') };
		}
		case 'color': {
			const hex = hexOf(value);
			return hex ? { value: hex } : { error: 'takes a hex colour like "#ffcc88"' };
		}
		case 'vector3':
			return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n))
				? value.some((n) => (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max))
					? { error: 'each of [x, y, z] ' + rangeWords(f) }
					: { value: [...value] }
				: { error: 'takes [x, y, z]' };
		case 'string': {
			if (typeof value !== 'string') return { error: 'takes text' };
			const max = f.maxLength ?? 120;
			if (value.length > max) return { error: 'at most ' + max + ' characters' };
			return { value };
		}
		case 'list': {
			if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return { error: 'takes a list of words like ["a", "b"]' };
			if (f.maxItems !== undefined && value.length > f.maxItems) return { error: 'at most ' + f.maxItems + ' items' };
			const max = f.maxLength ?? 64;
			if (value.some((v) => v.length > max)) return { error: 'each at most ' + max + ' characters' };
			if (f.options) {
				const bad = value.filter((v) => !f.options?.some((o) => String(o).toLowerCase() === v.toLowerCase()));
				if (bad.length) return { error: 'each one of ' + f.options.join(', ') + ' (not ' + bad.slice(0, 3).join(', ') + ')' };
				return { value: value.map((v) => String(f.options?.find((o) => String(o).toLowerCase() === v.toLowerCase()))) };
			}
			return { value: [...value] };
		}
		default:
			return { error: 'cannot be written' };
	}
}

/** an area-relative key back to its full path @param {string} area @param {string} key */
export const pathOf = (area, key) => (key ? area + '.' + key : area);

/** a value as the answer carries it: numbers rounded to 4 decimals, colours already hex @param {any} v @returns {any} */
function tidy(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null;
	if (Array.isArray(v)) return v.map(tidy);
	return v;
}

/**
 * The describe answer of one area on one target: each field with its value and limits.
 * @param {AreaDef} area @param {any} o @param {(key: string) => boolean} [want] which keys (absent = all)
 */
export function describeArea(area, o, want) {
	const fields = area.fields(o).filter((f) => !want || want(f.key));
	return {
		area: area.id,
		label: area.label,
		fields: fields.map((f) => {
			/** @type {Record<string, any>} */
			const row = { path: pathOf(area.id, f.key), label: f.label, type: f.type };
			if (!f.writeOnly && f.get) {
				let value;
				try {
					value = f.get(o);
				} catch {
					value = undefined;
				}
				row.value = value === undefined ? null : tidy(value);
			}
			for (const k of /** @type {const} */ (['min', 'max', 'step', 'unit', 'options', 'maxItems', 'nullable', 'readOnly', 'writeOnly', 'note'])) if (f[k] !== undefined && f[k] !== false) row[k] = f[k];
			return row;
		})
	};
}

/**
 * A `paths` filter of the describe call (["light", "physics.lock"]) → which areas and keys to answer.
 * @param {any} paths @returns {((area: string, key: string) => boolean) | null} null = everything
 */
export function pathFilter(paths) {
	if (!Array.isArray(paths) || !paths.length) return null;
	const wanted = paths.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim());
	if (!wanted.length) return null;
	return (area, key) => wanted.some((w) => { const full = pathOf(area, key); return full === w || full.startsWith(w + '.') || area === w; });
}

/**
 * Plan a target's writes: check every [path, value] against the areas this target has, and group the good ones
 * by area (one setter call each). Pure: the caller applies the plan.
 * @param {AreaDef[]} areas the areas registered for this target kind @param {any} o the target
 * @param {[string, any][]} pairs
 * @returns {{plan: {area: AreaDef, patch: Record<string, any>, paths: string[]}[], errors: string[]}}
 */
export function planWrites(areas, o, pairs) {
	/** @type {Map<string, {area: AreaDef, patch: Record<string, any>, paths: string[]}>} */
	const by = new Map();
	/** @type {string[]} */
	const errors = [];
	const here = areas.filter((a) => a.applies(o));
	for (const [path, value] of pairs) {
		const p = splitPath(path);
		if ('error' in p) {
			errors.push(p.error);
			continue;
		}
		const area = areas.find((a) => a.id === p.area);
		if (!area) {
			errors.push(path + ': no area "' + p.area + '"; here: ' + here.map((a) => a.id).join(', '));
			continue;
		}
		if (!area.applies(o)) {
			errors.push(path + ': ' + (area.notHere?.(o) ?? 'this has no ' + area.label + ' section') + '; here: ' + here.map((a) => a.id).join(', '));
			continue;
		}
		if (p.slot !== null) {
			errors.push(path + ': ' + area.id + ' has no numbered slots');
			continue;
		}
		const fields = area.fields(o);
		const f = fields.find((x) => x.key === p.key);
		if (!f) {
			const keys = fields.filter((x) => !x.readOnly).map((x) => pathOf(area.id, x.key));
			errors.push(path + ': no such field; ' + area.id + ' takes ' + (keys.length ? keys.join(', ') : 'nothing here (read-only)'));
			continue;
		}
		const checked = checkValue(f, value);
		if ('error' in checked) {
			errors.push(path + ': ' + checked.error + (f.note ? ' (' + f.note + ')' : ''));
			continue;
		}
		const slot = by.get(area.id) ?? { area, patch: {}, paths: [] };
		slot.patch[f.key] = checked.value;
		slot.paths.push(path);
		by.set(area.id, slot);
	}
	return { plan: [...by.values()], errors };
}

/**
 * The values a set left behind, read back through the same fields (so the answer says what the scene now holds).
 * @param {{area: AreaDef, paths: string[]}[]} plan @param {any} o @returns {Record<string, any>}
 */
export function readBack(plan, o) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const { area, paths } of plan) {
		const fields = area.fields(o);
		for (const path of paths) {
			const p = splitPath(path);
			if ('error' in p) continue;
			const f = fields.find((x) => x.key === p.key);
			if (!f || f.writeOnly || !f.get) {
				out[path] = 'done';
				continue;
			}
			try {
				const v = f.get(o);
				out[path] = v === undefined ? null : tidy(v);
			} catch {
				out[path] = null;
			}
		}
	}
	return out;
}
