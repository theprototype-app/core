// AGEN-06: ONE reading of a call that is nearly right, for every path a call takes. Import-free, so the app's
// assistant (src/lib/ai/tools.js repairToolCall), the agent package's bridge (mcpServer.js) and the app's
// object-reference reading (src/lib/ai/objectRef.js) share these and cannot drift:
//   nameKey(raw)              a tool name as models spell it (`functions.createLathe`, "Search-Assets") in the listed form
//   distance(a, b)            edit distance (near tool names, near object names)
//   nearestTool(name, names)  the real tool a made-up name most likely means, or null
//   coerceArgs(args, schema)  a list / object sent as the JSON string that spells it, read as what it says
// What each path DOES with a near name stays its own rule: the assistant runs it, the bridge answers "use <name>",
// and a remote caller (the connector) gets exact names only: nothing here is used to repair a remote call.

/**
 * A tool name in the listed form: the last part after a `.` or `:` prefix, camelCase split, lower case, spaces and
 * dashes as `_`. @param {unknown} raw @returns {string}
 */
export function nameKey(raw) {
	return (String(raw || '')
		.split(/[.:]/)
		.pop() ?? '')
		.trim()
		.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
		.toLowerCase()
		.replace(/[\s-]+/g, '_');
}

/** Levenshtein distance, capped (names are short) @param {string} a @param {string} b */
export function distance(a, b) {
	const d = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		let prev = d[0];
		d[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const t = d[j];
			d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = t;
		}
	}
	return d[b.length];
}

/**
 * The real tool a made-up name most likely means, or null. Case and separators, a singular / plural, a
 * `functions.` prefix, then the closest spelling (at most a quarter of the name off) or the one name that holds all
 * of its words. @param {string} name @param {string[]} names the session's tools
 */
export function nearestTool(name, names) {
	const key = nameKey(name);
	if (!key) return null;
	for (const k of [key, key + 's', key.replace(/s$/, ''), key.replace(/es$/, '')]) if (names.includes(k)) return k;
	let best = null;
	let bestD = Infinity;
	for (const n of names) {
		const d = distance(key, n);
		if (d < bestD) (best = n), (bestD = d);
	}
	if (best && bestD <= Math.max(1, Math.floor(key.length / 4))) return best;
	const words = key.split('_').filter((w) => w.length > 2);
	const holders = names.filter((n) => words.length > 1 && words.every((w) => n.includes(w)));
	return holders.length === 1 ? holders[0] : null;
}

/** @param {any} s @returns {string[]} */
const typesOf = (s) => (!s || typeof s !== 'object' ? [] : Array.isArray(s.type) ? s.type : typeof s.type === 'string' ? [s.type] : []);

/**
 * A value sent as a string where the schema has no string: the list or object the string spells,
 * else the value as it was. @param {any} v @param {any} schema @returns {any}
 */
function fromString(v, schema) {
	const types = typesOf(schema);
	if (!types.length || types.includes('string')) return v;
	const s = v.trim();
	if ((types.includes('array') && s.startsWith('[')) || (types.includes('object') && s.startsWith('{'))) {
		try {
			const p = JSON.parse(s);
			if ((Array.isArray(p) && types.includes('array')) || (p && typeof p === 'object' && !Array.isArray(p) && types.includes('object'))) return p;
		} catch {
			/* not JSON: the tab says what is wrong */
		}
		return v;
	}
	// one word where the schema wants a list of words ("model" for kinds: ["model"])
	if (types.includes('array') && typesOf(schema.items).includes('string') && s && !s.startsWith('[')) return [v];
	// a number or a switch as text ("20", "true") is left to the app: it reads them in one place for every tool,
	// names each reading in the answer's `coerced`, and refuses the ambiguous ones (" 20", "yes") with the accepted form (113)
	return v;
}

/**
 * Arguments read the way the tool's schema says (see the header). Returns the same object when nothing changed.
 * @param {any} args @param {any} schema the tool's inputSchema @param {number} [depth]
 * @returns {{ args: any, fixed: string[] }} fixed = the fields read from a string
 */
export function coerceArgs(args, schema, depth = 0) {
	/** @type {string[]} */
	const fixed = [];
	/** @param {any} v @param {any} s @param {string} path @param {number} d @returns {any} */
	const walk = (v, s, path, d) => {
		if (!s || typeof s !== 'object' || d > 4) return v;
		if (typeof v === 'string') {
			const out = fromString(v, s);
			if (out !== v) {
				fixed.push(path);
				return walk(out, s, path, d + 1);
			}
			return v;
		}
		if (Array.isArray(v) && s.items && typeof s.items === 'object') {
			let changed = false;
			const out = v.map((x, i) => {
				const y = walk(x, s.items, path + '[' + i + ']', d + 1);
				if (y !== x) changed = true;
				return y;
			});
			return changed ? out : v;
		}
		if (v && typeof v === 'object' && !Array.isArray(v) && s.properties && typeof s.properties === 'object') {
			/** @type {Record<string, any> | null} */
			let out = null;
			for (const [k, sub] of Object.entries(s.properties)) {
				if (!(k in v)) continue;
				const y = walk(v[k], sub, path ? path + '.' + k : k, d + 1);
				if (y !== v[k]) (out ??= { ...v })[k] = y;
			}
			return out ?? v;
		}
		return v;
	};
	const out = walk(args, schema, '', depth);
	return { args: out, fixed };
}
