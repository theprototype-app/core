// Roadmap 107b P1 (lane 107b-play) — PLAY AND TEST INPUT, the pure half: what a press of a HUD element would do,
// worked out from the element alone (playTool.js does it in the person's tab). Imports NOTHING.
//
// A press is the hand's own act, element by element (HudElement.svelte / HudLayer's ring):
//   button   pulse its HUD Button nodes                       (the click)
//   toggle   flip the value (or set `value`), then the pulse    (the pair a pointer click writes)
//   slider   the value, clamped to min..max and snapped to step (a drag)
//   dropdown the option's TEXT (value = the text or its index)  (a pick)
//   tabs     the INDEX (value = the index or the option's text) (a tab press)
// A text field is never typed into by a tool, and a kind with no hand control (text, bar, image ...) is not pressed.

/** the first-use kinds (showGrants.GRANT_KINDS): Play for you, and game presses for you — each its own question */
export const PLAY_KIND = 'play';
export const PRESS_KIND = 'press';
/** a Play check asks on a question of its own: an Always for `play` (start and stop) never covers a check, and an Always
 * given on the check's question covers later checks only (owner, 20 Dec) */
export const CHECK_KIND = 'playcheck';

/** pacing per app, calls a minute */
export const PLAY_PER_MINUTE = 6;
export const PRESS_PER_MINUTE = 30;

/** how long after a press the report waits for the pulse to reach its consumers (a few ticks), ms */
export const SETTLE_MS = 300;

/** the kinds a press reaches */
export const PRESS_KINDS = /** @type {const} */ (['button', 'toggle', 'slider', 'dropdown', 'tabs']);

/**
 * Find an element by id in every HUD document. @param {Record<string, any>} docs `hudDocs` ({key: {screens}})
 * @param {string} id @returns {{el: any, key: string, screen: any} | null}
 */
export function findElement(docs, id) {
	const want = String(id ?? '').trim();
	if (!want) return null;
	for (const [key, doc] of Object.entries(docs ?? {}))
		for (const screen of doc?.screens ?? []) for (const el of screen?.elements ?? []) if (String(el?.id) === want) return { el, key, screen };
	return null;
}

/** the element's options as the screen lists them @param {any} el @param {any} [runtime] */
export function optionsOf(el, runtime) {
	return String(runtime?.options ?? el?.options ?? '')
		.split(',')
		.map((o) => o.trim())
		.filter(Boolean);
}

/**
 * What pressing `el` does, or why it cannot. PURE.
 * @param {any} el the element @param {{value?: any, current?: any, runtime?: any}} input `current` = its value now
 * @returns {{error: string} | {kind: string, write?: {value: any}, pulse: boolean, words: string}}
 */
export function pressPlan(el, input = {}) {
	const kind = String(el?.kind ?? '');
	const name = String(el?.label || el?.text || el?.id || 'it').slice(0, 40);
	const value = input.value;
	if (kind === 'textfield') return { error: 'a text field is not typed into by a tool: ask the person to type in it' };
	if (!(/** @type {readonly string[]} */ (PRESS_KINDS)).includes(kind))
		return { error: 'element "' + String(el?.id ?? '') + '" is a ' + (kind || 'thing') + ', not a control a player presses (button, toggle, slider, dropdown, tabs)' };
	if (el?.enabled === false) return { error: '"' + name + '" is switched off (disabled) on the screen: a player cannot press it' };
	if (kind === 'button') {
		if (value !== undefined) return { error: 'a button takes no value: leave value out' };
		return { kind, pulse: true, words: 'pressed ' + name };
	}
	if (kind === 'toggle') {
		if (value !== undefined && typeof value !== 'boolean') return { error: 'a toggle takes value true or false (or none = flip it)' };
		const next = value === undefined ? !input.current : value;
		return { kind, write: { value: next }, pulse: true, words: 'switched ' + name + (next ? ' on' : ' off') };
	}
	if (kind === 'slider') {
		const n = Number(value);
		if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return { error: 'a slider needs value: a number' };
		const min = Number.isFinite(Number(el?.min)) ? Number(el.min) : 0;
		const max = Number.isFinite(Number(el?.max)) ? Number(el.max) : 100;
		const step = Number(el?.step) > 0 ? Number(el.step) : 1;
		let v = Math.min(max, Math.max(min, n));
		v = Math.min(max, min + Math.round((v - min) / step) * step);
		v = Math.round(v * 1e6) / 1e6;
		return { kind, write: { value: v }, pulse: false, words: 'set ' + name + ' to ' + v + (v !== n ? ' (its range is ' + min + '..' + max + ', step ' + step + ')' : '') };
	}
	// dropdown / tabs: one of the options shown
	const options = optionsOf(el, input.runtime);
	if (!options.length) return { error: '"' + name + '" has no options' };
	let at = -1;
	if (typeof value === 'number' && Number.isInteger(value)) at = value;
	else if (typeof value === 'string') at = options.findIndex((o) => o.toLowerCase() === value.trim().toLowerCase());
	if (at < 0 || at >= options.length) return { error: 'value must be one of ' + options.map((o) => JSON.stringify(o)).join(', ') + ' (or its index, from 0)' };
	return { kind, write: { value: kind === 'tabs' ? at : options[at] }, pulse: false, words: 'picked "' + options[at] + '" on ' + name };
}

/**
 * Check a press call's arguments. PURE.
 * @param {any} args @returns {{error: string} | {hud: string, value?: any} | {click: string}}
 */
export function pressTarget(args) {
	const hud = typeof args?.hud === 'string' ? args.hud.trim() : '';
	const click = typeof args?.click === 'string' ? args.click.trim() : '';
	if (hud && click) return { error: 'give hud or click, not both (one press per call)' };
	if (hud) return { hud: hud.slice(0, 120), ...(args.value !== undefined ? { value: args.value } : {}) };
	if (click) {
		if (args.value !== undefined) return { error: 'a click takes no value' };
		return { click: click.slice(0, 120) };
	}
	return { error: 'press needs hud (a HUD element id, as hud {action: "list"} gives them) or click (an object uuid or exact name)' };
}

/** the do of a play_mode call @param {any} args @returns {'start'|'stop'|'status'|'check'|null} */
export function playDo(args) {
	const d = String(args?.do ?? 'status');
	return d === 'start' || d === 'stop' || d === 'status' || d === 'check' ? d : null;
}

// ---------------------------------------------------------------- the Play check (gaps-play-check G3)

/** a Play check: seconds in Play by default, the most it takes, and the most places it visits */
export const CHECK_SECONDS = 3;
export const CHECK_MAX_SECONDS = 30;
export const CHECK_MAX_STOPS = 8;
/** checks a minute on one page (two 30 s checks leave the person half of every minute) */
export const CHECK_PER_MINUTE = 2;
/** the shortest stay at one place (a walk-up trigger needs a few ticks), seconds */
export const CHECK_MIN_STAY = 0.5;

/**
 * The plan of a check, checked: how long it stays in Play and where it puts the player. PURE.
 * `go` entries: an object uuid or exact name, or a point [x, y, z] (the feet) / [x, z] (the floor there).
 * @param {any} args
 * @returns {{seconds: number, stay: number, go: (string | number[])[]} | {error: string}}
 */
export function checkPlan(args) {
	const raw = args?.seconds;
	if (raw !== undefined && (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0)) return { error: 'seconds: a number above 0 (at most ' + CHECK_MAX_SECONDS + ')' };
	const seconds = Math.min(CHECK_MAX_SECONDS, raw ?? CHECK_SECONDS);
	const list = args?.go === undefined ? [] : Array.isArray(args.go) && args.go.length && typeof args.go[0] === 'number' ? [args.go] : Array.isArray(args.go) ? args.go : [args.go];
	if (list.length > CHECK_MAX_STOPS) return { error: 'go: at most ' + CHECK_MAX_STOPS + ' places per check' };
	/** @type {(string | number[])[]} */
	const go = [];
	for (const g of list) {
		if (typeof g === 'string' && g.trim()) go.push(g.trim().slice(0, 120));
		else if (Array.isArray(g) && (g.length === 2 || g.length === 3) && g.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e5)) go.push(g.slice());
		else return { error: 'go: each place is an object uuid or exact name, or a point [x, y, z] (the feet) or [x, z] (on the floor there)' };
	}
	const stay = Math.max(CHECK_MIN_STAY, seconds / Math.max(1, go.length));
	if (stay * Math.max(1, go.length) > CHECK_MAX_SECONDS + 1e-9) return { error: 'that check would take over ' + CHECK_MAX_SECONDS + ' s: fewer places' };
	return { seconds: Math.round(stay * Math.max(1, go.length) * 10) / 10, stay, go };
}

/**
 * Where a player stands to be AT an object: over its middle, feet at its base (inside a zone, at a pickup, at a
 * talker's feet); in a flat one (a pad, a plate) at half its height, so the body is inside a sensor pad and within a
 * step of a solid one's top. PURE.
 * @param {{min: number[], max: number[]}} box the object's world box
 * @returns {number[]} the feet point
 */
export function standAt(box) {
	const flat = box.max[1] - box.min[1] < 0.5;
	return [(box.min[0] + box.max[0]) / 2, flat ? (box.min[1] + box.max[1]) / 2 : box.min[1], (box.min[2] + box.max[2]) / 2];
}

/**
 * What a check may have changed and can put back, per object: place, size, shown, own colour. PURE over plain rows.
 * @typedef {{p: number[], q: number[], s: number[], v: boolean, parent: string, c?: number, o?: number}} ObjectState
 * @param {Map<string, ObjectState>} before @param {Map<string, ObjectState>} after
 * @returns {{changed: string[], added: string[], gone: string[]}}
 */
export function stateDiff(before, after) {
	const near = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-5);
	const changed = [];
	const gone = [];
	for (const [id, a] of before) {
		const b = after.get(id);
		if (!b) gone.push(id);
		else if (!near(a.p, b.p) || !near(a.q, b.q) || !near(a.s, b.s) || a.v !== b.v || a.parent !== b.parent || a.c !== b.c || a.o !== b.o) changed.push(id);
	}
	const added = [...after.keys()].filter((id) => !before.has(id));
	return { changed, added, gone };
}

/**
 * The editor view as numbers, and whether two of them are the same place (the "your view is back" check). PURE.
 * @param {{position: number[], quaternion: number[], target: number[] | null} | null} a
 * @param {{position: number[], quaternion: number[], target: number[] | null} | null} b
 */
export function sameView(a, b) {
	if (!a || !b) return false;
	const near = (/** @type {number[]} */ x, /** @type {number[]} */ y, eps = 1e-4) => x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) <= eps);
	return near(a.position, b.position) && near(a.quaternion, b.quaternion) && (!a.target || !b.target || near(a.target, b.target));
}

/**
 * The nodes whose trigger stamp moved between two `flowTriggers` reads, oldest first. A COPY of runtimeCore's
 * `firedBetween` (inspect's own list) kept here so the press does not pull the runtime tools into show's chunk (the
 * export-files ceiling); tests/unit/play107b.test.js pins that the two answer the same rows. PURE.
 * @param {Record<string, {lastT?: number, count?: number}>} before @param {Record<string, {lastT?: number, count?: number}>} after
 * @param {(id: string) => any} nodeOf @param {(uuid: string) => string} nameOf
 */
export function firedSince(before, after, nodeOf, nameOf) {
	/** @type {any[]} */
	const rows = [];
	for (const [id, t] of Object.entries(after ?? {})) {
		const b = before?.[id];
		if (b && b.lastT === t.lastT && b.count === t.count) continue;
		const n = nodeOf(id);
		/** @type {any} */
		const row = { node: id, type: n?.type ?? 'node', name: n ? String(n?.data?.label && n.data.label !== n.type ? n.data.label : n?.type ?? 'node') : id, at: t.lastT };
		if (n?.__graph && n.__graph !== 'scene') row.on = nameOf(n.__graph) || n.__graph;
		const times = Number.isFinite(t.count) && Number.isFinite(b?.count) ? /** @type {number} */ (t.count) - /** @type {number} */ (b?.count) : null;
		if (times !== null && times > 1) row.times = times;
		rows.push(row);
	}
	return rows.sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at)).map(({ at: _a, ...r }) => r);
}

/** the game shell in a few fields (inspect's `game` view) @param {any} g @param {any} [result] roundBest.js resultFacts */
export function gameFacts(g, result = null) {
	const vars = Object.fromEntries(Object.entries(g?.vars ?? {}).slice(0, 40));
	return { state: g?.state, round: g?.round, ...(g?.outcome ? { outcome: g.outcome } : {}), ...(result ? { result } : {}), vars };
}

/** the HUD's live values (inspect's `hud` view) @param {Record<string, any> | null | undefined} runtime */
export function hudFacts(runtime) {
	return Object.fromEntries(Object.entries(runtime ?? {}).slice(0, 40).map(([k, v]) => [k, typeof v === 'object' && v !== null ? (v.text ?? v.value ?? v) : v]));
}
