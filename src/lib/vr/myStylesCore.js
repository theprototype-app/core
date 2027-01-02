// A PERSON'S OWN MENU STYLES (files in their Explorer), the rules without the stores: which file counts, how the choice
// is written, when a changed style may be drawn, and what a new read of the chosen file does. Pure, a leaf.

/** the choice's value for a file: `my:<file id>`. The choice is tied to the FILE (its id), never to a name */
export const MY = 'my:';
/** this long without a press before a changed style is drawn: nothing moves under a finger */
export const QUIET_MS = 400;

/**
 * May this Explorer row be offered as the person's own style? Only a .json text file that is theirs alone: not shared by
 * them, not from a peer, not once from a peer, not carried by a scene. (A file that came inside an opened project has
 * no mark of its own in the Explorer, so it counts as the person's.) Pure.
 * @param {any} item an Explorer row @returns {boolean}
 */
export function isOwnStyleFile(item) {
	if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') return false;
	if (!/\.json$/i.test(item.name)) return false;
	return !item.share && !item.sharedBy && !item.wasShared && !item.owner && !item.sceneShare;
}

/** @param {string} id @returns {string} */
export const myChoice = (id) => MY + id;
/** the file id of a choice value, or '' @param {any} value @returns {string} */
export const myIdOf = (value) => (typeof value === 'string' && value.startsWith(MY) && value.length > MY.length ? value.slice(MY.length) : '');

/**
 * May a changed style be drawn now? Not while a press is held, and not before QUIET_MS after the last press ended.
 * @param {number} now @param {number} held how many controllers hold a press @param {number} lastPressAt when a press last began or ended
 * @returns {boolean}
 */
export const mayRedraw = (now, held, lastPressAt) => held <= 0 && now - lastPressAt >= QUIET_MS;

/**
 * @typedef {{id: string, hash: string, style: any, problem: string}} Active the chosen file as it is drawn: `style` is the
 *   last GOOD read (null: none yet), `problem` says what is wrong with the newest save ('' = nothing)
 */

/**
 * What a new read of the chosen file does. A good read replaces the style; a faulty one keeps the last good style and
 * names the fault; a missing file ends the choice (null: the caller falls back to Round). Pure.
 * @param {Active | null} was @param {string} id the chosen file
 * @param {{hash: string, ok: boolean, style: any, notes: string[]} | null} read null = the file is gone or no longer the person's own
 * @returns {Active | null}
 */
export function afterRead(was, id, read) {
	if (!read) return null;
	const last = was && was.id === id ? was.style : null;
	if (read.ok) return { id, hash: read.hash, style: read.style, problem: '' };
	return { id, hash: read.hash, style: last, problem: read.notes[0] || 'this style cannot be read' };
}

/** a file's name as a label: no ending, no control or direction characters, 40 letters at most (as a style's own name) @param {string} name */
export function plainName(name) {
	const plain = [...String(name ?? '').replace(/\.json$/i, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\ufeff]/g, '')].slice(0, 40).join('').trim();
	return plain || 'Style file';
}

/**
 * The row's note. A fault with a good look before it: that look stays. A fault and no good look yet: the plain tablet is
 * shown. The chosen file not there now: Round is shown and the choice is kept. Pure.
 * @param {{problem: string, hasLook: boolean, away: boolean, module?: boolean}} s @returns {string}
 */
export function styleNote(s) {
	if (s.away) return `The chosen style's ${s.module ? 'module is not loaded' : 'file is not there'} now, so Round is shown. Your choice is kept`;
	if (!s.problem) return '';
	return s.hasLook ? `This style file has a fault, so the last good look stays: ${s.problem}` : `This style file has a fault, so the plain tablet is shown: ${s.problem}`;
}

/**
 * The selector's entries for the person's files, by name: "<name>, my file". A faulty file is listed too (so the person
 * sees why it does nothing) with its fault. Pure.
 * @param {{id: string, name: string, ok: boolean, title?: string, problem?: string}[]} files
 * @returns {{value: string, label: string, problem: string}[]}
 */
export function myOptions(files) {
	return files
		.map((f) => ({ value: myChoice(f.id), label: `${(f.ok && f.title) || plainName(f.name)}, my file`, problem: f.ok ? '' : f.problem || 'cannot be read' }))
		.sort((a, b) => a.label.localeCompare(b.label));
}

// ---- styles a MODULE brings (provides.vrMenuStyles) ----

/** the choice's value for a module's style: `mod:<module id>:<its place in the module's list>` */
export const MOD = 'mod:';
/** at most this many styles are read from one module */
export const MODULE_STYLES_MAX = 4;
const MODULE_ID = /^[A-Za-z0-9_.-]{1,64}$/;
/** a module id a choice value can carry. Another id brings no styles: its choice could not be written @param {any} id */
export const moduleIdOk = (id) => typeof id === 'string' && MODULE_ID.test(id);

/** @param {string} moduleId @param {number} n @returns {string} */
export const modChoice = (moduleId, n) => `${MOD}${moduleId}:${n}`;
/** the module and place of a choice value, or null @param {any} value @returns {{moduleId: string, n: number} | null} */
export function modOf(value) {
	if (typeof value !== 'string' || !value.startsWith(MOD)) return null;
	const cut = value.lastIndexOf(':');
	const moduleId = value.slice(MOD.length, cut);
	const place = value.slice(cut + 1);
	const n = Number(place);
	if (cut <= MOD.length || !MODULE_ID.test(moduleId) || !/^\d$/.test(place) || n >= MODULE_STYLES_MAX) return null;
	return { moduleId, n };
}

/**
 * The styles of one module's `provides.vrMenuStyles`, checked. Not a list, or too many: nothing is taken. A faulty
 * style is left out (a module's style is never listed with a fault: its author fixes it). `check` is the checker
 * (menuStyleCheck.js: checkMenuStyle). Pure.
 * @param {any} raw @param {(object: any) => {ok: boolean, style: any, notes: string[]}} check
 * @returns {{styles: {n: number, style: any}[], notes: string[]}}
 */
export function moduleStylesOf(raw, check) {
	if (!Array.isArray(raw)) return { styles: [], notes: ['provides.vrMenuStyles must be a list'] };
	if (raw.length > MODULE_STYLES_MAX) return { styles: [], notes: [`provides.vrMenuStyles holds more than ${MODULE_STYLES_MAX} styles`] };
	/** @type {{n: number, style: any}[]} */ const styles = [];
	/** @type {string[]} */ const notes = [];
	raw.forEach((object, n) => {
		const got = check(object);
		if (got.ok) styles.push({ n, style: got.style });
		else notes.push(`style ${n + 1}: ${got.notes[0] || 'cannot be read'}`);
	});
	return { styles, notes };
}

/**
 * The selector's entries for module styles: "<name>, from <module name>". Pure.
 * @param {{moduleId: string, n: number, module: string, style: {name: string}}[]} list
 * @returns {{value: string, label: string}[]}
 */
export function moduleOptions(list) {
	return list.map((s) => ({ value: modChoice(s.moduleId, s.n), label: `${s.style.name}, from ${plainName(s.module)}` })).sort((a, b) => a.label.localeCompare(b.label));
}

/** the offer's words: a module brings a style, the person may try it @param {string} module @param {string} style */
export const offerWords = (module, style) => `"${plainName(module)}" brings a menu style for the headset: "${style}". Try it?`;
