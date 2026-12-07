// Roadmap 107 T0 — THE CONNECTOR'S LISTING DIET (the app's half, the help answer, is src/lib/agent/toolHelp.js). claude.ai receives every tool description and schema at the
// start of every chat, so the connector lists a SHORT form: what a tool is for, the one rule that prevents the
// most common wrong call, and every field with its type. Nothing is removed from the contract: every tool,
// action, argument, type, enum, limit and `required` stays; only prose is shortened. The full text (the fine
// tool's own description and schema, which the tab, `serve` and local agents still list) is one call away:
// what_can_you_do {tool, action}. Pure: no SDK, no browser.

/** byte budgets of the listing (UTF-8). `catalog.test.mjs` holds the whole list to LISTING_BUDGET. */
export const DIET = Object.freeze({
	/** a family action's line (its object's description) */
	action: 140,
	/** a field's description inside a family action */
	field: 64,
	/** a field's description on a standalone tool (fewer fields, read more often) */
	ownField: 100,
	/** a description one level further in (a field of a field) */
	inner: 64,
	/** a standalone tool's own text stays whole up to here; a longer one with no written brief is cut to it */
	tool: 500,
	/** 107b-tier3: a rarer action whose lean field list costs this much or more lists no fields (askFirstSchema) */
	askFirst: 150
});

/** the whole connector listing (the tools as tools/list sends them), in bytes: 107 T0 set 110 KB; 107b-int-1 raised it ONCE to
 * 125 KB for part 2 (claude:9, 29 Nov). The ceiling for all of part 2 is 135 KB / 55k measured tokens: past it, a third
 * tier as its own lane, never another raise. 107b-int-3 (wave 3 union) took the one raise to 135 KB (claude:9 ruling 29 Nov);
 * after the 108 union it is the measured listing rounded UP to the next 2 KB, a ratchet and not headroom: 127,171 B on the
 * 107b-int-3 union (30 Nov) -> 128,000. 110 listing-diet (1 Dec, claude:9: target <= 110,000 before the 110 lanes add
 * their text): measured on the same union and rounded UP to the next 1,000 -> 110,000. Each 110 lane has 600 bytes of
 * listing; the rest of its text is on demand (what_can_you_do). 191-int (2 Dec, claude:9 on #782: set ONCE to the measured
 * 1.91 union rounded up, <= 118,000): 111,851 B on the union (96 bones + constraints, show publish) -> 112,000.
 * 110-int (1.92, the ONE raise claude:9 allowed for the 110 lanes, <= 118,000; after 1.92 it only goes down): 115,394 B
 * on the 1.92 union (18 PRs + mesh-session-2 + scene-check-2) rounded UP to the next 1,000 -> 116,000. */
export const LISTING_BUDGET = 116_000;

/** @type {Set<string>} */
const NONE = new Set();

/** a text that tells the agent how a question to a person is answered: never shortened (rule 5) */
export const CONSENT = /needsConfirm|confirmId/;

/** the mark of a shortened text: the rest is in what_can_you_do {tool, action} */
export const MORE = '…';

/** @param {string} s */
const bytes = (s) => new TextEncoder().encode(s).length;

/** the sentences of a description (a full stop followed by a space and a new sentence; "e.g." and decimals stay whole) */
/** @param {string} text @returns {string[]} */
export function sentences(text) {
	const t = String(text ?? '').replace(/\s+/g, ' ').trim();
	if (!t) return [];
	/** @type {string[]} */
	const out = [];
	let from = 0;
	const re = /[.!?](?=\s+[A-Z"'`([{])/g;
	for (let m = re.exec(t); m; m = re.exec(t)) {
		const piece = t.slice(from, m.index + 1);
		// "e.g. A …", "i.e. The …" are not sentence ends
		if (/\b(e\.g|i\.e|vs|approx)\.$/.test(piece)) continue;
		out.push(piece.trim());
		from = m.index + 1;
	}
	const rest = t.slice(from).trim();
	if (rest) out.push(rest);
	return out;
}

/**
 * 110 (listing-diet) — THE CONSENT SENTENCES of a text: each sentence that tells the agent how a question to a person is
 * answered (needsConfirm / confirmId), word for word. `sentences` ends a sentence only before a capital letter (so "e.g."
 * and "0.5 m" stay whole), and tool texts go on in lower case ("… not green). top = the objects …; access says …"), so
 * one "sentence" could be a whole description: status was listed with its full text a second time (1,544 bytes for one
 * 212-byte sentence about openQuestions). Such a run is split again at every full stop that is followed by a space, and
 * only the pieces that name needsConfirm / confirmId are consent. Abbreviations stay whole.
 * @param {string} text @returns {string[]}
 */
export function consentSentences(text) {
	/** @type {string[]} */
	const out = [];
	for (const run of sentences(text)) {
		if (!CONSENT.test(run)) continue;
		let from = 0;
		const re = /[.!?](?=\s+\S)/g;
		for (let m = re.exec(run); m; m = re.exec(run)) {
			const piece = run.slice(from, m.index + 1);
			if (/\b(e\.g|i\.e|vs|approx)\.$/.test(piece)) continue;
			if (CONSENT.test(piece)) out.push(piece.trim());
			from = m.index + 1;
		}
		const rest = run.slice(from).trim();
		if (rest && CONSENT.test(rest)) out.push(rest);
	}
	return out;
}

/**
 * The start of a text within `max` bytes: whole sentences while they fit; a first sentence that is too long is cut
 * at its last clause break and marked with MORE. A text that already fits comes back as it is.
 * @param {string} text @param {number} max @returns {string}
 */
export function brief(text, max) {
	const t = String(text ?? '').replace(/\s+/g, ' ').trim();
	if (bytes(t) <= max) return t;
	const all = sentences(t);
	let out = '';
	for (const s of all) {
		const next = out ? out + ' ' + s : s;
		if (bytes(next) > max - 2) break;
		out = next;
	}
	if (out) return out + ' ' + MORE;
	// the first sentence alone is too long: cut at a clause break, never inside a word
	const first = all[0] ?? t;
	let cut = '';
	for (const ch of first) {
		if (bytes(cut + ch) > max - 2) break;
		cut += ch;
	}
	const breaks = ['; ', ': ', ' — ', ', ', ' ('].map((b) => cut.lastIndexOf(b)).filter((i) => i > cut.length * 0.45);
	const at = breaks.length ? Math.max(...breaks) : cut.lastIndexOf(' ');
	return (at > 0 ? cut.slice(0, at) : cut).replace(/[\s,;:(—-]+$/, '') + MORE;
}

/** a description that only says the field's own name again ("the name", "Name.", "uuids") @param {string} key @param {string} text */
export function repeatsName(key, text) {
	const words = (/** @type {string} */ s) =>
		s
			.replace(/([a-z])([A-Z])/g, '$1 $2')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.replace(/\b(the|a|an|its|of|this|object|objects)\b/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
	const k = words(key);
	const d = words(text);
	return !d || d === k || d + 's' === k || d === k + 's';
}

/**
 * A schema with its prose shortened: every property, type, enum, limit, `required` and nesting stays; a description
 * is cut to `max` bytes (brief), and dropped when it only repeats the property name. `examples` go (they are in the
 * full text). Never changes a non-description keyword.
 * @param {any} schema @param {number} max 0 = no descriptions at all (names, types, enums and limits only)
 * @param {string} [key] the property this schema sits under @param {number} [inner] the budget inside a field (default max)
 * @param {Set<string>} [whole] field names whose description stays as it is
 * @returns {any}
 */
export function dietSchema(schema, max, key = '', inner = max, whole = NONE) {
	if (Array.isArray(schema)) return schema.map((s) => dietSchema(s, max, key, inner, whole));
	if (!schema || typeof schema !== 'object') return schema;
	/** @type {Record<string, any>} */
	const out = {};
	for (const [k, v] of Object.entries(schema)) {
		if (k === 'examples') continue;
		if (k === 'description' && typeof v === 'string') {
			// consent is never shortened: how a question to a person is answered stays word for word
			if (CONSENT.test(v) || whole.has(key)) out[k] = v;
			else if (max > 0 && !(key && repeatsName(key, v))) out[k] = brief(v, max);
		} else if (k === 'properties' && v && typeof v === 'object') {
			// a field's own fields (one level further in) take the tighter `inner` budget
			out[k] = Object.fromEntries(Object.entries(v).map(([name, s]) => [name, dietSchema(s, key ? inner : max, name, inner, whole)]));
		} else if (k === 'enum' || k === 'required' || k === 'default' || k === 'const') {
			out[k] = v;
		} else out[k] = dietSchema(v, max, key, inner, whole);
	}
	return out;
}

/** keywords a lean schema drops: a scalar's type and every numeric limit (the tab still enforces them) */
const LIMITS = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'multipleOf', 'default']);
const SCALARS = new Set(['string', 'number', 'integer', 'boolean']);

/**
 * 110 (listing-diet) — A DESCRIBED schema as the listing carries it: dietSchema's short texts on a lean frame. For a
 * tier-1 action and a standalone tool, after dietSchema: no numeric limit (minimum, maxItems …), no scalar `type`
 * (string, number, integer, boolean: the name and the text say it, "hex like #ff8800", "0-1", "[x,y,z]"), no `items`
 * that says nothing but a scalar type. What stays: every field name at every depth, every description, enum,
 * `required` and `default`, what is an array or an object, and a union type (`["integer", "string"]`, or the scalar
 * alternatives of an anyOf / oneOf). So a tier-1 action is a tier-2 one plus its texts. The tab checks every call against the full schema and its refusal names the
 * help call; types and limits in full are what_can_you_do {tool, action}.
 * @param {any} schema @param {boolean} [union] this schema is an alternative of an anyOf / oneOf @returns {any}
 */
export function slimSchema(schema, union = false) {
	if (Array.isArray(schema)) return schema.map((s) => slimSchema(s));
	if (!schema || typeof schema !== 'object') return schema;
	/** @type {Record<string, any>} */
	const out = {};
	for (const [k, v] of Object.entries(schema)) {
		if (k !== 'default' && LIMITS.has(k)) continue;
		// an alternative of anyOf / oneOf keeps its scalar type: there the type IS the union ("a number or [x, y, z]")
		if (k === 'type' && typeof v === 'string' && SCALARS.has(v) && !union) continue;
		if (k === 'properties' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v).map(([name, s]) => [name, slimSchema(s)]));
		else if ((k === 'anyOf' || k === 'oneOf') && Array.isArray(v)) out[k] = v.map((s) => slimSchema(s, true));
		else if (k === 'items') {
			const items = slimSchema(v);
			if (items && typeof items === 'object' && Object.keys(items).length) out[k] = items;
		} else if (k === 'enum' || k === 'required' || k === 'const' || k === 'default' || k === 'description') out[k] = v;
		else out[k] = slimSchema(v);
	}
	return out;
}

/**
 * A RARER action's schema as the listing carries it: every field NAME at every depth, what is an array or an object,
 * every enum and `required`; no descriptions (consent text excepted), no scalar types, no limits. The agent reads
 * what_can_you_do {tool, action} before calling it; the tab checks the call against the full schema either way.
 * @param {any} schema @returns {any}
 */
export function leanSchema(schema) {
	if (Array.isArray(schema)) return schema.map(leanSchema);
	if (!schema || typeof schema !== 'object') return schema;
	/** @type {Record<string, any>} */
	const out = {};
	for (const [k, v] of Object.entries(schema)) {
		if (k === 'examples' || LIMITS.has(k)) continue;
		if (k === 'description') {
			if (typeof v === 'string' && CONSENT.test(v)) out[k] = v;
		} else if (k === 'type') {
			if (!(typeof v === 'string' && SCALARS.has(v))) out[k] = v;
		} else if (k === 'properties' && v && typeof v === 'object') {
			out[k] = Object.fromEntries(Object.entries(v).map(([name, s]) => [name, leanSchema(s)]));
		} else if (k === 'items') {
			const items = leanSchema(v);
			if (items && typeof items === 'object' && Object.keys(items).length) out[k] = items;
		} else if (k === 'enum' || k === 'required' || k === 'const') out[k] = v;
		else out[k] = leanSchema(v);
	}
	return out;
}

/**
 * local-tool-compact (Q22): a schema with its default values taken out — every `default` key, and the default clauses of
 * its descriptions ("(the default)", "(default 0.5)", ", the default"). Nothing else changes.
 * @param {any} schema @returns {any}
 */
export function withoutDefaults(schema) {
	if (Array.isArray(schema)) return schema.map(withoutDefaults);
	if (!schema || typeof schema !== 'object') return schema;
	/** @type {Record<string, any>} */
	const out = {};
	for (const [k, v] of Object.entries(schema)) {
		if (k === 'default') continue;
		if (k === 'description' && typeof v === 'string') out[k] = v.replace(/\s*\((?:the )?default\b[^)]*\)/gi, '').replace(/,\s*the default(?=[;,)])/gi, '');
		else if (k === 'properties' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v).map(([name, s]) => [name, withoutDefaults(s)]));
		else out[k] = withoutDefaults(v);
	}
	return out;
}

/**
 * 107b-tier3 — a THIRD-TIER action's schema as the listing carries it: no fields but the ones a consent text describes
 * (confirmId / wait, word for word) and the `required` names. The agent reads what_can_you_do {tool, action} first; the
 * tab checks the call against the full schema either way, and its refusal names that call.
 * @param {any} schema the fine tool's own input schema @returns {any}
 */
export function askFirstSchema(schema) {
	const consent = Object.entries(schema?.properties ?? {}).filter(([, p]) => typeof p?.description === 'string' && CONSENT.test(p.description));
	return {
		type: 'object',
		...(consent.length ? { properties: Object.fromEntries(consent.map(([name, p]) => [name, leanSchema(p)])) } : {}),
		...(Array.isArray(schema?.required) && schema.required.length ? { required: schema.required } : {})
	};
}

/**
 * listing-diet (1.95): a nested object that lists its `properties` drops `"type": "object"`, and an array that lists its
 * `items` drops `"type": "array"`: the properties / items say it (~2.2 KB of the connector listing). The root keeps its
 * type (MCP wants an object there), and so does an alternative of an anyOf / oneOf (there the type tells the
 * alternatives apart), an object with no properties and an array with no items (`{"type": "array"}` is the only thing
 * that says it). The tab checks every call against the full schema either way.
 * @param {any} schema @param {boolean} [root] the root, or an anyOf / oneOf alternative: its type stays @returns {any}
 */
export function impliedObjects(schema, root = true) {
	if (Array.isArray(schema)) return schema.map((s) => impliedObjects(s, false));
	if (!schema || typeof schema !== 'object') return schema;
	/** @type {Record<string, any>} */
	const out = {};
	const implied =
		!root &&
		((schema.type === 'object' && schema.properties && typeof schema.properties === 'object' && Object.keys(schema.properties).length > 0) ||
			(schema.type === 'array' && schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)));
	for (const [k, v] of Object.entries(schema)) {
		if (k === 'type' && implied) continue;
		if (k === 'properties' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v).map(([name, s]) => [name, impliedObjects(s, false)]));
		else if ((k === 'anyOf' || k === 'oneOf') && Array.isArray(v)) out[k] = v.map((s) => impliedObjects(s, true));
		else if (k === 'items') out[k] = impliedObjects(v, false);
		else if (k === 'enum' || k === 'required' || k === 'const' || k === 'default' || k === 'description' || k === 'examples') out[k] = v;
		else out[k] = impliedObjects(v, false);
	}
	return out;
}

/**
 * Fields that mean the same in several actions of one family, written ONCE: a top-level field whose (shortened)
 * description is the same text in two or more actions. Returns the shared lines and the action schemas without them.
 * @param {[string, any][]} actions [action, its dieted object schema]
 * @returns {{shared: [string, string][], actions: [string, any][]}}
 */
export function shareFields(actions) {
	/** @type {Map<string, number>} */
	const seen = new Map();
	for (const [, schema] of actions)
		for (const [name, p] of Object.entries(schema?.properties ?? {})) {
			if (typeof p?.description !== 'string') continue;
			const id = name + '\n' + p.description;
			seen.set(id, (seen.get(id) ?? 0) + 1);
		}
	/** one line per field NAME: a name with two different shared texts keeps both in place (they differ per action) */
	/** @type {Map<string, string[]>} */
	const byName = new Map();
	for (const [id, n] of seen) {
		if (n < 2) continue;
		const [name, text] = id.split('\n');
		byName.set(name, [...(byName.get(name) ?? []), text]);
	}
	/** @type {[string, string][]} */
	const shared = [...byName].filter(([, texts]) => texts.length === 1).map(([name, texts]) => [name, texts[0]]);
	const drop = new Map(shared);
	return {
		shared,
		actions: actions.map(([action, schema]) => [
			action,
			{
				...schema,
				properties: Object.fromEntries(
					Object.entries(schema?.properties ?? {}).map(([name, p]) => {
						if (drop.get(name) !== p?.description) return [name, p];
						const { description: _d, ...rest } = p;
						return [name, rest];
					})
				)
			}
		])
	};
}

/**
 * listing-headroom (1.95): a field text the listing already carries is not sent twice. A field whose NAME and
 * (shortened) text both repeat a field met earlier in the walk is listed bare: its type, enum, required and
 * structure stay, only the repeated prose goes. `seen` (name -> texts) carries over between calls, so one tool
 * can be walked against another first (update_objects after create_objects, LIKE_FIELDS). Consent texts stay
 * whole wherever they repeat (rule 5). The fine schema keeps every text: what_can_you_do {tool} answers it.
 * @param {any} schema @param {Map<string, Set<string>>} [seen] filled in as it walks @returns {any}
 */
export function bareRepeats(schema, seen = new Map()) {
	/** @param {any} s @returns {any} */
	const walk = (s) => {
		if (Array.isArray(s)) return s.map(walk);
		if (!s || typeof s !== 'object') return s;
		/** @type {Record<string, any>} */
		const out = {};
		for (const [k, v] of Object.entries(s)) {
			if (k !== 'properties' || !v || typeof v !== 'object' || Array.isArray(v)) {
				out[k] = walk(v);
				continue;
			}
			out[k] = Object.fromEntries(
				Object.entries(v).map(([name, f]) => {
					const text = f?.description;
					if (typeof text !== 'string' || CONSENT.test(text)) return [name, walk(f)];
					const texts = seen.get(name) ?? new Set();
					if (!texts.has(text)) {
						seen.set(name, texts.add(text));
						return [name, walk(f)];
					}
					const { description: _d, ...rest } = f;
					return [name, walk(rest)];
				})
			);
		}
		return out;
	};
	return walk(schema);
}
