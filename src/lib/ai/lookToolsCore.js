// Roadmap 85 L1-L5 — the PURE half of the look tools (imports only the pure add_image core; the unit layer runs it):
// what a texture source may be, how a `materials` payload takes a map or new sampler state, a shader
// graph checked against the node catalog, a post stack request checked against the effect registry.
import { isPrivateHost } from './imageToolCore.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile

/** the texture slots L1 names → three's material key; both spellings are accepted */
export const MAP_SLOTS = /** @type {Record<string, string>} */ (
	Object.assign(Object.create(null), {
		albedo: 'map',
		map: 'map',
		normal: 'normalMap',
		normalMap: 'normalMap',
		roughness: 'roughnessMap',
		roughnessMap: 'roughnessMap',
		metalness: 'metalnessMap',
		metalnessMap: 'metalnessMap',
		emissive: 'emissiveMap',
		emissiveMap: 'emissiveMap',
		ao: 'aoMap',
		aoMap: 'aoMap',
		height: 'bumpMap',
		bumpMap: 'bumpMap'
	})
);

/** three's key → the word tools say */
export const SLOT_WORD = /** @type {Record<string, string>} */ ({
	map: 'albedo',
	normalMap: 'normal',
	roughnessMap: 'roughness',
	metalnessMap: 'metalness',
	emissiveMap: 'emissive',
	aoMap: 'ao',
	bumpMap: 'height'
});

/** slots holding COLOUR data (sRGB); the rest are raw numbers */
const COLOR_SLOTS = new Set(['map', 'emissiveMap']);
/** @param {string} key */
export const isColorSlot = (key) => COLOR_SLOTS.has(key);

/** how many bytes a URL texture may be */
export const URL_MAX_BYTES = 16 * 1024 * 1024;
/** the image types a URL may answer with (never SVG: nothing executed) */
export const URL_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];

/** a library content hash (sha-256 hex; older items may be shorter) */
const HASH = /^[0-9a-f]{16,128}$/i;

/**
 * Check a texture URL. https only, no credentials, no address a page should not reach on an agent's
 * say-so (loopback, private ranges, `.local`).
 * @param {string} url @returns {{ok: true, url: string} | {ok: false, error: string}}
 */
export function checkTextureUrl(url) {
	/** @type {URL} */
	let u;
	try {
		u = new URL(url);
	} catch {
		return { ok: false, error: 'not a URL' };
	}
	if (u.protocol !== 'https:') return { ok: false, error: 'https URLs only' };
	if (u.username || u.password) return { ok: false, error: 'a URL with a user name or password is refused' };
	// 85a-int: ONE private-host rule for every agent URL fetch (add_image's), so the two cannot drift
	if (isPrivateHost(u.hostname)) return { ok: false, error: 'a local or private address is refused' };
	return { ok: true, url: u.href };
}

/**
 * What the file's first bytes say it is, or null: a server's Content-Type is a claim, and these are
 * the only formats the texture path decodes.
 * @param {Uint8Array} b @returns {string | null}
 */
export function sniffImageType(b) {
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
	const tag = (/** @type {number} */ at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
	if (tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'image/webp';
	if (tag(4) === 'ftyp' && (tag(8) === 'avif' || tag(8) === 'avis')) return 'image/avif';
	return null;
}

/**
 * One texture source as given. A raw string that is neither stays refused (1.48.0's rule).
 * @param {any} value @returns {{clear: true} | {hash: string} | {url: string} | {error: string}}
 */
export function parseMapSource(value) {
	if (value === null) return { clear: true };
	if (value && typeof value === 'object' && !Array.isArray(value)) {
		if (typeof value.hash === 'string') return parseMapSource(value.hash);
		if (typeof value.url === 'string') return parseMapSource(value.url);
	}
	if (typeof value !== 'string' || !value.trim()) return { error: 'takes a library image hash, an https URL, or null to clear' };
	const text = value.trim();
	if (HASH.test(text)) return { hash: text.toLowerCase() };
	if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
		const checked = checkTextureUrl(text);
		return checked.ok ? { url: checked.url } : { error: checked.error + ': ' + text.slice(0, 60) };
	}
	return { error: '"' + text.slice(0, 40) + '" is neither a library image hash nor an https URL' };
}

/**
 * The `maps` argument, read. @param {any} maps
 * @returns {{slots: Record<string, any>, errors: string[]}} slots keyed by three's key
 */
export function parseMaps(maps) {
	/** @type {Record<string, any>} */
	const slots = {};
	/** @type {string[]} */
	const errors = [];
	if (maps === undefined) return { slots, errors };
	if (!maps || typeof maps !== 'object' || Array.isArray(maps)) return { slots, errors: ['maps: an object like {"albedo": "<hash or https URL>", "normal": null}'] };
	for (const [word, value] of Object.entries(maps)) {
		const key = MAP_SLOTS[word];
		if (!key) {
			errors.push('maps.' + word + ': unknown slot — albedo, normal, roughness, metalness, emissive or ao');
			continue;
		}
		const source = parseMapSource(value);
		if ('error' in source) errors.push('maps.' + word + ': ' + source.error);
		else slots[key] = source;
	}
	return { slots, errors };
}

/**
 * A number three MULTIPLIES a map by, when it would hide the map: metalness 0 × any metalness map is
 * 0, and a black emissive × any emissive map is black. These are what the Inspector's user would set
 * by hand after seeing nothing happen; a value the call gives itself always wins.
 * @param {string[]} added three's keys of the maps this call sets
 * @param {{metalness?: number, emissive?: any}} current the material's numbers now (emissive as a hex string)
 * @param {Record<string, any>} given the fields of the call
 * @returns {Record<string, any>} fields to set as well
 */
export function fieldsForMaps(added, current, given) {
	/** @type {Record<string, any>} */
	const out = {};
	if (added.includes('metalnessMap') && given.metalness === undefined && !current.metalness) out.metalness = 1;
	if (added.includes('roughnessMap') && given.roughness === undefined) out.roughness = 1;
	if (added.includes('emissiveMap') && given.emissive === undefined && (!current.emissive || /^#?0{6}$/.test(String(current.emissive)))) out.emissive = '#ffffff';
	return out;
}

/**
 * The three texture JSON of a payload's slot, whichever map keys it holds.
 * @param {any} payload @param {number} slot @param {string[]} [only] three's keys
 * @returns {{key: string, texture: any}[]}
 */
export function payloadTextures(payload, slot, only) {
	const material = payload?.materials?.[slot];
	if (!material) return [];
	/** @type {{key: string, texture: any}[]} */
	const out = [];
	for (const key of Object.keys(SLOT_WORD)) {
		if (only && !only.includes(key)) continue;
		const id = material[key];
		if (!id) continue;
		const texture = (payload.textures ?? []).find((/** @type {any} */ t) => t.uuid === id);
		if (texture) out.push({ key, texture });
	}
	return out;
}

/**
 * Write tiling / offset / rotation on a slot's textures (L4). A texture shared with another slot gets
 * its own copy, so tiling one does not move the other. Tiling needs REPEAT or it smears the border.
 * @param {any} payload @param {number} slot @param {{tiling?: number[], offset?: number[], rotation?: number}} t
 * @param {string[] | undefined} only three's keys @param {() => string} newId
 * @returns {string[]} the slots written (three's keys)
 */
export function setPayloadTransform(payload, slot, t, only, newId) {
	const material = payload?.materials?.[slot];
	/** @type {string[]} */
	const written = [];
	if (!material) return written;
	for (const { key, texture } of payloadTextures(payload, slot, only)) {
		const sharedElsewhere = (payload.materials ?? []).some(
			(/** @type {any} */ m, /** @type {number} */ i) =>
				Object.keys(SLOT_WORD).some((k) => m[k] === texture.uuid && !(i === slot && k === key))
		);
		const target = sharedElsewhere ? { ...texture, uuid: newId() } : texture;
		if (sharedElsewhere) {
			payload.textures.push(target);
			material[key] = target.uuid;
		}
		if (t.tiling) target.repeat = [...t.tiling];
		if (t.offset) target.offset = [...t.offset];
		if (t.rotation !== undefined) {
			target.rotation = t.rotation;
			// 107: about the image's corner, as the Inspector's Rotation row turns it (its wire message carries no
			// centre, so a peer and a later Inspector edit agree only on the corner)
			target.center = [0, 0];
		}
		const repeats = (target.repeat ?? [1, 1]).some((/** @type {number} */ n) => n !== 1) || (target.offset ?? [0, 0]).some((/** @type {number} */ n) => n !== 0);
		if (repeats) target.wrap = [1000, 1000]; // THREE.RepeatWrapping
		written.push(key);
	}
	// 107: the Inspector reads (and a later image adopts) the material's stored tiling first, so it must say the same
	// numbers: written from the base colour map (or the first map written) — the one the Tiling rows describe
	const lead = payloadTextures(payload, slot, written.includes('map') ? ['map'] : written.slice(0, 1))[0]?.texture;
	if (lead && (!only || written.includes('map') || !material.map)) {
		const tt = { repeat: [...(lead.repeat ?? [1, 1])], offset: [...(lead.offset ?? [0, 0])], rotation: lead.rotation ?? 0 };
		const identity = tt.repeat[0] === 1 && tt.repeat[1] === 1 && tt.offset[0] === 0 && tt.offset[1] === 0 && !tt.rotation;
		const ud = { ...(material.userData ?? {}) };
		if (identity) delete ud.texTransform;
		else ud.texTransform = tt;
		material.userData = ud;
	}
	return written;
}

/**
 * Check `{tiling, offset, rotation}`. @param {any} args
 * @returns {{tiling?: number[], offset?: number[], rotation?: number, errors: string[]}}
 */
export function parseUvTransform(args) {
	/** @type {{tiling?: number[], offset?: number[], rotation?: number, errors: string[]}} */
	const out = { errors: [] };
	const pair = (/** @type {any} */ v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n));
	if (args?.tiling !== undefined) {
		const v = typeof args.tiling === 'number' ? [args.tiling, args.tiling] : args.tiling;
		if (!pair(v) || v.some((/** @type {number} */ n) => Math.abs(n) > 1000 || n === 0)) out.errors.push('tiling: [u, v] (or one number), not 0, at most 1000');
		else out.tiling = v;
	}
	if (args?.offset !== undefined) {
		if (!pair(args.offset) || args.offset.some((/** @type {number} */ n) => Math.abs(n) > 1000)) out.errors.push('offset: [u, v], at most 1000');
		else out.offset = args.offset;
	}
	if (args?.rotation !== undefined) {
		if (!Number.isFinite(args.rotation)) out.errors.push('rotation: radians');
		else out.rotation = args.rotation;
	}
	return out;
}

/**
 * Per-face UV (the owner's connector row): project triangles along their mean normal so the face
 * group exactly fills 0..1, then tile, rotate about the middle and offset. Pure over the triangles
 * (`[{x,y,z},{x,y,z},{x,y,z}]`), which is what readTriangles gives.
 * @param {{x: number, y: number, z: number}[][]} tris @param {{tiling?: number[], offset?: number[], rotation?: number}} t
 * @returns {number[][][]} per triangle, three [u, v]
 */
export function projectFaceUvs(tris, t = {}) {
	const n = [0, 0, 0];
	for (const tri of tris) {
		const [a, b, c] = tri;
		const u = [b.x - a.x, b.y - a.y, b.z - a.z];
		const v = [c.x - a.x, c.y - a.y, c.z - a.z];
		n[0] += u[1] * v[2] - u[2] * v[1];
		n[1] += u[2] * v[0] - u[0] * v[2];
		n[2] += u[0] * v[1] - u[1] * v[0];
	}
	const len = Math.hypot(n[0], n[1], n[2]) || 1;
	const w = [n[0] / len, n[1] / len, n[2] / len];
	// the image's up is the world's up unless the face looks straight along it (a top or a bottom:
	// then -z, so a label on top reads from the front)
	const up = Math.abs(w[1]) > 0.99 ? [0, 0, w[1] > 0 ? -1 : 1] : [0, 1, 0];
	// right = up × normal: looking AT the face (against its normal), u runs to the viewer's right
	const r = [up[1] * w[2] - up[2] * w[1], up[2] * w[0] - up[0] * w[2], up[0] * w[1] - up[1] * w[0]];
	const rl = Math.hypot(r[0], r[1], r[2]) || 1;
	const right = [r[0] / rl, r[1] / rl, r[2] / rl];
	const top = [w[1] * right[2] - w[2] * right[1], w[2] * right[0] - w[0] * right[2], w[0] * right[1] - w[1] * right[0]];
	const dot = (/** @type {any} */ p, /** @type {number[]} */ d) => p.x * d[0] + p.y * d[1] + p.z * d[2];
	let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
	for (const tri of tris)
		for (const p of tri) {
			const a = dot(p, right), b = dot(p, top);
			uMin = Math.min(uMin, a); uMax = Math.max(uMax, a);
			vMin = Math.min(vMin, b); vMax = Math.max(vMax, b);
		}
	const su = uMax - uMin || 1;
	const sv = vMax - vMin || 1;
	const [tu, tv] = t.tiling ?? [1, 1];
	const [ou, ov] = t.offset ?? [0, 0];
	const cos = Math.cos(t.rotation ?? 0);
	const sin = Math.sin(t.rotation ?? 0);
	return tris.map((tri) =>
		tri.map((p) => {
			// fitted 0..1, centred for the rotation
			const a = (dot(p, right) - uMin) / su - 0.5;
			const b = (dot(p, top) - vMin) / sv - 0.5;
			const x = a * cos - b * sin;
			const y = a * sin + b * cos;
			return [(x + 0.5) * tu + ou, (y + 0.5) * tv + ov];
		})
	);
}

// ---- shader graphs --------------------------------------------------------------------------

/** how big a graph an agent may write (the editor has no limit; the wire does) */
export const SHADER_MAX_NODES = 200;
export const SHADER_MAX_EDGES = 400;

/**
 * Check a graph against the node catalog BEFORE it reaches the store: an unknown type or socket the
 * compiler would only half-explain ("Nothing is connected…"), said per node with what is allowed.
 * @param {{nodes: any[], edges: any[]}} graph
 * @param {(key: string) => any} defOf shaderNodeDef @param {string[]} allTypes
 * @param {(def: any, stageTaps: boolean) => string[]} [inputsOf]
 * @returns {string[]} errors
 */
export function checkShaderGraph(graph, defOf, allTypes, inputsOf) {
	/** @type {string[]} */
	const errors = [];
	const nodes = graph?.nodes ?? [];
	const edges = graph?.edges ?? [];
	if (nodes.length > SHADER_MAX_NODES) errors.push('too many nodes (' + nodes.length + ', the limit is ' + SHADER_MAX_NODES + ')');
	if (edges.length > SHADER_MAX_EDGES) errors.push('too many edges (' + edges.length + ', the limit is ' + SHADER_MAX_EDGES + ')');
	const byId = new Map();
	for (const node of nodes) {
		if (byId.has(node.id)) errors.push('node id "' + node.id + '" is used twice');
		byId.set(node.id, node);
		if (!defOf(node.type)) errors.push('node "' + node.id + '": unknown type "' + node.type + '" (one of: ' + allTypes.join(', ') + ')');
	}
	const socketNames = (/** @type {any[]} */ list) => (list ?? []).map((s) => s.name);
	for (const edge of edges) {
		const from = byId.get(edge.source);
		const to = byId.get(edge.target);
		const label = edge.source + (edge.sourceHandle ? '.' + edge.sourceHandle : '') + ' -> ' + edge.target + (edge.targetHandle ? '.' + edge.targetHandle : '');
		if (!from) {
			errors.push('edge ' + label + ': no node "' + edge.source + '"');
			continue;
		}
		if (!to) {
			errors.push('edge ' + label + ': no node "' + edge.target + '"');
			continue;
		}
		const fromDef = defOf(from.type);
		const toDef = defOf(to.type);
		if (fromDef && edge.sourceHandle && !socketNames(fromDef.outputs).includes(edge.sourceHandle))
			errors.push('edge ' + label + ': a ' + from.type + ' has no output "' + edge.sourceHandle + '" (' + socketNames(fromDef.outputs).join(', ') + ')');
		const inputs = toDef ? (inputsOf ? inputsOf(toDef, true) : socketNames(toDef.inputs)) : [];
		if (toDef && !edge.targetHandle) errors.push('edge ' + label + ': say which input of the ' + to.type + ' (' + inputs.join(', ') + ')');
		else if (toDef && !inputs.includes(edge.targetHandle)) errors.push('edge ' + label + ': a ' + to.type + ' has no input "' + edge.targetHandle + '" (' + inputs.join(', ') + ')');
	}
	return errors;
}

/**
 * A compiled graph's params as an agent reads them: which name a flow's `setuniform` node takes. Only a
 * float can be driven (the node's value socket is a number, flowRuntime "NUMBERS only").
 * @param {any[]} irUniforms @returns {{node: string, param: string, uniform: string, type: string, value: any, drivable: boolean}[]}
 */
export function uniformsOf(irUniforms) {
	return (irUniforms ?? [])
		.filter((u) => u && !u.clock && u.nodeId)
		.map((u) => ({ node: u.nodeId, param: u.param, uniform: u.name, type: u.type, value: u.hash !== undefined ? u.hash : u.value, drivable: u.type === 'float' }));
}

/**
 * Merge new nodes + edges into a graph: a node of a known id replaces it, an edge is added once.
 * @param {{nodes: any[], edges: any[]}} graph @param {{nodes: any[], edges: any[]}} add
 * @param {{nodes?: string[]}} [remove] node ids to drop first, with their edges
 */
export function mergeShaderGraph(graph, add, remove = {}) {
	const gone = new Set(remove.nodes ?? []);
	const nodes = graph.nodes.filter((n) => !gone.has(n.id));
	let edges = graph.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target));
	for (const node of add?.nodes ?? []) {
		const at = nodes.findIndex((n) => n.id === node.id);
		if (at >= 0) nodes[at] = { ...nodes[at], ...node, position: node.position ?? nodes[at].position, data: { ...nodes[at].data, ...node.data } };
		else nodes.push(node);
	}
	for (const edge of add?.edges ?? []) {
		// an input takes ONE wire, so a new one replaces what was there
		edges = edges.filter((e) => !(e.target === edge.target && (e.targetHandle ?? '') === (edge.targetHandle ?? '')));
		edges.push(edge);
	}
	return { nodes, edges };
}

// ---- the post stack -------------------------------------------------------------------------

/** how many effects one look may hold through this tool */
export const POST_MAX_EFFECTS = 24;

/** other words models use for a param, per effect kind @type {Record<string, Record<string, string>>} */
const POST_PARAM_ALIASES = {
	bloom: { threshold: 'luminanceThreshold', smoothing: 'luminanceSmoothing', strength: 'intensity' },
	grain: { intensity: 'opacity', amount: 'opacity', strength: 'opacity' },
	vignette: { intensity: 'darkness', strength: 'darkness' },
	scanlines: { intensity: 'opacity' },
	dotscreen: { intensity: 'opacity' },
	pixelation: { size: 'granularity' }
};

/** an effect's params with its aliases renamed (a real name given too wins) @param {string} kind @param {any} params */
export function postParamAliases(kind, params) {
	const table = POST_PARAM_ALIASES[kind];
	if (!table || !params || typeof params !== 'object' || Array.isArray(params)) return params;
	const out = { ...params };
	for (const [alias, key] of Object.entries(table)) {
		if (!Object.hasOwn(out, alias)) continue;
		if (out[key] === undefined) out[key] = out[alias];
		delete out[alias];
	}
	return out;
}

/**
 * Check one effect's params against its registry row. Numbers are clamped to the row's range, a select
 * must be one of its options, anything the row does not name is an error.
 * @param {any} def postEffectDef's row @param {any} params
 * @returns {{params: Record<string, any>, errors: string[]}}
 */
export function checkPostParams(def, params) {
	/** @type {Record<string, any>} */
	const out = {};
	/** @type {string[]} */
	const errors = [];
	if (params === undefined || params === null) return { params: out, errors };
	if (typeof params !== 'object' || Array.isArray(params)) return { params: out, errors: ['params: an object'] };
	const rows = def?.params ?? [];
	const known = rows.map((/** @type {any} */ p) => p.key);
	for (const [key, value] of Object.entries(params)) {
		const row = rows.find((/** @type {any} */ p) => p.key === key);
		if (!row) {
			errors.push('no param "' + key + '" (' + known.join(', ') + ')');
			continue;
		}
		if (row.type === 'select') {
			const options = (row.options ?? []).map((/** @type {any} */ o) => o.value);
			if (!options.includes(value)) errors.push(key + ': one of ' + options.join(', '));
			else out[key] = value;
		} else if (row.type === undefined || row.type === 'number' || row.type === 'range') {
			const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
			if (typeof n !== 'number' || !Number.isFinite(n)) errors.push(key + ': takes a number');
			else out[key] = Math.min(row.max ?? Infinity, Math.max(row.min ?? -Infinity, n));
		} else if (row.type === 'toggle' || row.type === 'boolean') {
			if (typeof value !== 'boolean') errors.push(key + ': true or false');
			else out[key] = value;
		} else if (typeof value === 'object') {
			errors.push(key + ': takes a plain value');
		} else out[key] = value;
	}
	return { params: out, errors };
}

/**
 * Plan a set_post call against the stack as it is: effects are found by id, else by kind (so a retry
 * does not stack a second bloom), else added. `replace` drops everything the call does not name.
 * @param {{effects: any[]}} stack
 * @param {{effects?: any[], replace?: boolean}} args
 * @param {(kind: string) => any} defOf @param {string[]} kinds
 * @returns {{ops: any[], errors: string[]}} ops in order: {op: 'add'|'edit'|'remove'|'move', …}
 */
export function planPost(stack, args, defOf, kinds) {
	/** @type {any[]} */
	const ops = [];
	/** @type {string[]} */
	const errors = [];
	const wanted = args.effects ?? [];
	if (!Array.isArray(wanted)) return { ops, errors: ['effects: a list'] };
	if (wanted.length > POST_MAX_EFFECTS) errors.push('effects: at most ' + POST_MAX_EFFECTS);
	const current = stack.effects ?? [];
	const named = new Set();
	wanted.forEach((e, i) => {
		const at = 'effects[' + i + ']';
		if (!e || typeof e !== 'object') return void errors.push(at + ': an object like {"kind": "bloom", "params": {"intensity": 1}}');
		const entry = e.id ? current.find((x) => x.id === e.id) : current.find((x) => x.kind === e.kind && !named.has(x.id));
		if (e.id && !entry) return void errors.push(at + ': no effect "' + e.id + '" in this look');
		const kind = entry?.kind ?? e.kind;
		const def = defOf(kind);
		if (!def) return void errors.push(at + ': unknown kind "' + String(kind).slice(0, 40) + '" (one of: ' + kinds.join(', ') + ')');
		if (kind === 'graph') return void errors.push(at + ': a graph effect is made with ' + sayTool('create_post_graph'));
		if (entry) named.add(entry.id);
		if (e.remove === true) {
			if (entry) ops.push({ op: 'remove', id: entry.id, kind });
			return;
		}
		const checked = checkPostParams(def, postParamAliases(kind, e.params));
		for (const message of checked.errors) errors.push(at + ' (' + kind + '): ' + message);
		if (e.enabled !== undefined && typeof e.enabled !== 'boolean') errors.push(at + ': enabled is true or false');
		if (e.at !== undefined && !(Number.isInteger(e.at) && e.at >= 0)) errors.push(at + ': at is a position in the stack, from 0');
		ops.push(entry ? { op: 'edit', id: entry.id, kind, params: checked.params, enabled: e.enabled, at: e.at } : { op: 'add', kind, params: checked.params, enabled: e.enabled, at: e.at });
	});
	if (args.replace === true) for (const x of current) if (!named.has(x.id)) ops.unshift({ op: 'remove', id: x.id, kind: x.kind });
	return { ops, errors };
}

/** 107: GLSL words an expression may use besides its inputs a, b, c (built-in functions, types, and what the surface stage has in scope) */
const GLSL_WORDS = new Set(
	('abs acos acosh all any asin asinh atan atanh bool ceil clamp cos cosh cross degrees determinant distance dot equal exp exp2 faceforward false float ' +
		'floor fract greaterThan greaterThanEqual int inverse inversesqrt length lessThan lessThanEqual log log2 mat2 mat3 mat4 max min mix mod normalize not notEqual ' +
		'pow radians reflect refract round sign sin sinh smoothstep sqrt step tan tanh transpose true trunc vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 ' +
		'dFdx dFdy fwidth vUv vNormal vViewPosition gl_FragCoord gl_FrontFacing uv position normal cameraPosition PI time uShaderTime').split(' ')
);

/**
 * 107: what a shader graph would do that the author probably did not mean, said per node: nodes whose result reaches no
 * output (dangling), an output with nothing wired, and GLSL expression nodes whose text is invalid (an error) or names
 * something that is not in scope (a warning). Pure: the catalog is handed in.
 * @param {{nodes: any[], edges: any[]}} graph
 * @param {(type: string) => any} defOf
 * @param {{output: string, expressionProblem: (text: string) => string | null}} opts the domain's output node type
 * @returns {{errors: string[], warnings: string[], dangling: {node: string, type: string, label?: string}[]}}
 */
export function shaderGraphDiagnostics(graph, defOf, opts) {
	const nodes = graph?.nodes ?? [];
	const edges = graph?.edges ?? [];
	/** @type {string[]} */
	const errors = [];
	/** @type {string[]} */
	const warnings = [];
	const name = (/** @type {any} */ n) => 'node "' + n.id + '"' + (n.data?.label ? ' (' + String(n.data.label).slice(0, 40) + ')' : '');
	const outputs = nodes.filter((n) => n.type === opts.output);
	const reached = new Set(outputs.map((n) => n.id));
	const upstream = new Map();
	for (const e of edges) upstream.set(e.target, [...(upstream.get(e.target) ?? []), e.source]);
	const walk = [...reached];
	while (walk.length) {
		const id = walk.pop();
		for (const from of upstream.get(id) ?? []) if (!reached.has(from)) (reached.add(from), walk.push(from));
	}
	if (!outputs.length) warnings.push('there is no ' + opts.output + ' output node, so the graph changes nothing');
	else if (!outputs.some((o) => edges.some((e) => e.target === o.id))) warnings.push('nothing is wired into the ' + opts.output + ' output, so the graph changes nothing');
	const dangling = nodes
		.filter((n) => !reached.has(n.id) && !defOf(n.type)?.group?.startsWith?.('Output'))
		.map((n) => ({ node: String(n.id), type: String(n.type), ...(n.data?.label ? { label: String(n.data.label).slice(0, 60) } : {}) }));
	if (dangling.length)
		warnings.push(
			dangling.length + (dangling.length > 1 ? ' nodes are' : ' node is') + ' not wired to the ' + opts.output + ' output and do nothing: ' +
				dangling.slice(0, 8).map((d) => d.node + ' (' + d.type + ')').join(', ') + (dangling.length > 8 ? ' …' : '')
		);
	for (const n of nodes) {
		if (n.type !== 'glsl') continue;
		const text = String(n.data?.expression ?? 'a');
		const problem = opts.expressionProblem(text) ?? expressionShapeProblem(text);
		if (problem) {
			errors.push(name(n) + ', expression "' + text.slice(0, 80) + '": ' + problem);
			continue;
		}
		const unknown = [...new Set([...text.matchAll(/(^|[^.\w])([A-Za-z_]\w*)/g)].map((m) => m[2]))].filter((w) => !/^[abc]$/.test(w) && !GLSL_WORDS.has(w));
		if (unknown.length) warnings.push(name(n) + ', expression "' + text.slice(0, 80) + '": ' + unknown.slice(0, 4).map((w) => '`' + w + '`').join(', ') + ' is not an input here (a, b, c are) or a GLSL built-in; wire a value into a, b or c');
	}
	return { errors, warnings, dangling };
}

/** an expression's shape: something to compute, and no operator with nothing on one side @param {string} text */
function expressionShapeProblem(text) {
	const t = text.trim();
	if (!t) return 'it is empty';
	if (/^[*/%&|^<>=?:,]/.test(t) || /[-+*/%&|^<>=?:,!~]$/.test(t)) return 'an operator has nothing on one side';
	if (/[*/%][*/%]|[+\-*/%]\s*[*/%]|\(\s*\)|\(\s*[*/%,]|[,]\s*\)/.test(t.replace(/\b\w+\s*\(\s*\)/g, 'f'))) return 'two operators in a row, or empty brackets';
	return null;
}

// ---- 107b-faces: copy a whole material from one object to another -----------------------------------------------

/** the texture uuids a material JSON names (three writes a texture key as the texture's uuid) @param {any} m @param {Set<string>} known */
function textureRefsOf(m, known) {
	return Object.entries(m ?? {}).filter(([, v]) => typeof v === 'string' && known.has(v));
}

/**
 * 107b-faces: the target's `materials` payload with the source's look copied in, as ONE replace (the message a peer on an
 * older release already applies). Slots pair by index: a one-slot source (or `fromSlot`) dresses every target slot (or
 * just `toSlot`); a slot-list source copies slot i onto slot i, appends the slots the target lacks (they draw no faces
 * until faces + slot puts some there) and leaves the target's extra slots as they were. A target slot keeps what makes it
 * THAT slot — its material uuid (its id when it has no stored one), name, and slot data (id, off, link); the look is the
 * source's. Every copied texture gets its own uuid, so tiling one slot later never moves another (the 107 per-slot rule);
 * images are shared by uuid. Textures and images nothing names any more are dropped from the payload.
 * @param {any} target a private copy of the target's materialsPayload
 * @param {any} source the source's materialsPayload
 * @param {{fromSlot?: number | null, toSlot?: number | null, newId: () => string, vertexCount: number}} opts
 * @returns {{payload: any, pairs: number[][], appended: number[], kept: number[]} | {error: string}}
 */
export function copyMaterialsPayload(target, source, opts) {
	const S = source?.materials?.length ?? 0;
	const T = target?.materials?.length ?? 0;
	if (!S || !T) return { error: 'nothing to copy' };
	const fromSlot = opts.fromSlot ?? null;
	const toSlot = opts.toSlot ?? null;
	if (fromSlot !== null && !(fromSlot >= 0 && fromSlot < S)) return { error: 'from.slot: the source has ' + S + ' slot' + (S > 1 ? 's' : '') };
	if (toSlot !== null && !(toSlot >= 0 && toSlot < T)) return { error: 'slot: the target has ' + T + ' slot' + (T > 1 ? 's' : '') };
	if (S > 1 && fromSlot === null && toSlot !== null) return { error: 'slot with a slot-list source: give from.slot too (which of its ' + S + ' slots)' };
	const range = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);
	/** @type {number[][]} [target slot, source slot] */
	const pairs = fromSlot !== null || S === 1 ? (toSlot !== null ? [toSlot] : range(T)).map((t) => [t, fromSlot ?? 0]) : range(S).map((i) => [i, i]);
	const out = { ...target, materials: [...target.materials], textures: [...(target.textures ?? [])], images: [...(target.images ?? [])] };
	out.mapDataUrls = range(Math.max(T, ...pairs.map(([t]) => t + 1))).map((i) => target.mapDataUrls?.[i] ?? null);
	out.mapSources = out.mapDataUrls.map((/** @type {any} */ _, /** @type {number} */ i) => target.mapSources?.[i] ?? null);
	const srcTextures = new Map((source.textures ?? []).map((/** @type {any} */ t) => [t.uuid, t]));
	const known = new Set(srcTextures.keys());
	/** @type {Set<string>} */
	const images = new Set();
	for (const [t, s] of pairs) {
		const own = target.materials[t];
		const m = structuredClone(source.materials[s]);
		m.uuid = own ? own.uuid : opts.newId();
		m.name = own ? (own.name ?? '') : 'slot' + t;
		const userData = { ...(m.userData ?? {}) };
		delete userData.slot;
		if (own?.userData?.slot) userData.slot = structuredClone(own.userData.slot);
		m.userData = userData;
		for (const [key, ref] of textureRefsOf(m, known)) {
			const tex = { ...structuredClone(srcTextures.get(ref)), uuid: opts.newId() };
			out.textures.push(tex);
			m[key] = tex.uuid;
			if (typeof tex.image === 'string') images.add(tex.image);
		}
		out.materials[t] = m;
		out.mapDataUrls[t] = source.mapDataUrls?.[s] ?? null;
		out.mapSources[t] = source.mapSources?.[s] ?? null;
	}
	const have = new Set(out.images.map((/** @type {any} */ i) => i.uuid));
	for (const img of source.images ?? []) if (images.has(img.uuid) && !have.has(img.uuid)) out.images.push(structuredClone(img));
	// prune what no material names any more (an overwritten slot's old maps would ride the wire for nothing)
	const allTex = new Set(out.textures.map((/** @type {any} */ t) => t.uuid));
	const used = new Set(out.materials.flatMap((/** @type {any} */ m) => textureRefsOf(m, allTex).map(([, v]) => v)));
	out.textures = out.textures.filter((/** @type {any} */ t) => used.has(t.uuid));
	const usedImages = new Set(out.textures.map((/** @type {any} */ t) => t.image));
	out.images = out.images.filter((/** @type {any} */ i) => usedImages.has(i.uuid));
	// a one-material target growing a slot list: one covering group on slot 0, as addMaterialSlot does (a box's six
	// primitive groups would otherwise point four faces at slots that may not exist)
	if (T === 1 && out.materials.length > 1) out.groups = [{ start: 0, count: opts.vertexCount, materialIndex: 0 }];
	return { payload: out, pairs, appended: pairs.filter(([t]) => t >= T).map(([t]) => t), kept: range(T).filter((t) => !pairs.some(([p]) => p === t)) };
}

// ---- 107b-faces: texture size in metres -------------------------------------------------------------------------

/**
 * 107b-faces: how many metres ONE unit of texture space spans along u and along v on these triangles (world
 * positions): per triangle the tangent frame (dP/du, dP/dv) solved from its corners, weighted by its area. A texture
 * tiled `t` times then repeats every perUv / t metres, so a tile of `s` metres needs tiling perUv / s. `spread` is the
 * area-weighted relative deviation from that mean (0 = every face maps at one scale; a smart unwrap's packed islands
 * differ, and then the metres are an average). Degenerate triangles (no area, no UV area) are skipped.
 * @param {{p: number[][], uv: number[][]}[]} tris @returns {{perUv: number[], spread: number, triangles: number} | null}
 */
export function uvMetres(tris) {
	/** @type {{w: number, u: number, v: number}[]} */
	const rows = [];
	for (const t of tris) {
		if (!t?.p || !t?.uv) continue;
		const e1 = [0, 1, 2].map((k) => t.p[1][k] - t.p[0][k]);
		const e2 = [0, 1, 2].map((k) => t.p[2][k] - t.p[0][k]);
		const du1 = t.uv[1][0] - t.uv[0][0];
		const dv1 = t.uv[1][1] - t.uv[0][1];
		const du2 = t.uv[2][0] - t.uv[0][0];
		const dv2 = t.uv[2][1] - t.uv[0][1];
		const det = du1 * dv2 - du2 * dv1;
		const cx = e1[1] * e2[2] - e1[2] * e2[1];
		const cy = e1[2] * e2[0] - e1[0] * e2[2];
		const cz = e1[0] * e2[1] - e1[1] * e2[0];
		const area = Math.hypot(cx, cy, cz) / 2;
		if (Math.abs(det) < 1e-12 || area < 1e-12) continue;
		const T = [0, 1, 2].map((k) => (e1[k] * dv2 - e2[k] * dv1) / det);
		const B = [0, 1, 2].map((k) => (e2[k] * du1 - e1[k] * du2) / det);
		rows.push({ w: area, u: Math.hypot(T[0], T[1], T[2]), v: Math.hypot(B[0], B[1], B[2]) });
	}
	const W = rows.reduce((n, r) => n + r.w, 0);
	if (!rows.length || W <= 0) return null;
	const mu = rows.reduce((n, r) => n + r.w * r.u, 0) / W;
	const mv = rows.reduce((n, r) => n + r.w * r.v, 0) / W;
	const spread = rows.reduce((n, r) => n + r.w * Math.max(Math.abs(r.u - mu) / (mu || 1), Math.abs(r.v - mv) / (mv || 1)), 0) / W;
	return { perUv: [mu, mv], spread, triangles: rows.length };
}

/**
 * 107b-faces: set_uv `tileSize` = metres per repeat of the image: one number (square) or [u, v]. @param {any} v
 * @returns {{tileSize?: number[], error?: string}}
 */
export function parseTileSize(v) {
	if (v === undefined) return {};
	const pair = typeof v === 'number' ? [v, v] : v;
	if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 1000))
		return { error: 'tileSize: metres per repeat of the image, one number or [u, v], above 0 and at most 1000' };
	return { tileSize: pair };
}
