// mac-shortcut-labels: THE ONE formatter for shortcut text the user reads. Zero imports, like keyOf.js.
//
// The registry (shortcuts.js) spells every combo in its canonical `Ctrl+Alt+Shift+K` form and comboOf
// folds Meta into Ctrl, so on a Mac every `Ctrl+…` row ALSO answers Cmd. This file only changes what
// the label SAYS there. Two forms, as macOS itself writes them:
//   keyLabel - LABELS (menu-row hints, tooltips, placeholders, the shortcut sheet, Settings ▸ Shortcuts,
//              the palette): a combo with a key reads as glyphs, modifiers in Apple order Control,
//              Option, Shift, Command, then the key, no plus signs: `Ctrl+Shift+S` -> `⇧⌘S`.
//   keyText  - PROSE (sentences, toasts, hint lines, aria-labels): words, `Ctrl+S` -> `Cmd+S`.
// A bare modifier or a gesture (`hold Alt`, `Ctrl+click`, `Ctrl-click`) is words in both.
// keyText also leaves Esc out on a touch screen (noEsc).
// Everywhere else both functions return their argument unchanged (the same string, not a copy), so
// Linux / Windows labels cannot drift. The glyphs are text (U+2303 U+2325 U+21E7 U+2318), not emoji.
//
// Text that means the real Control key on a Mac too (Ctrl+wheel pinch, voice push-to-talk) is simply not
// passed through here. The mesh path pick has its own words per platform (faceEditState pathGestureKeys:
// Ctrl+click, Shift+Cmd+click on a Mac, where the browser takes Ctrl+click as a secondary click).

/** @type {boolean | null} */
let mac = null;

/** Is this a Mac (or an iPad / iPhone with a keyboard), where the command key is Cmd? */
export function isMacKeys() {
	if (mac === null) {
		const nav = typeof navigator === 'undefined' ? null : /** @type {any} */ (navigator);
		const p = String(nav?.userAgentData?.platform || nav?.platform || '');
		mac = /mac|iphone|ipad|ipod/i.test(p);
	}
	return mac;
}

/** For unit tests only: force the platform (null = detect again). @param {boolean | null} value */
export function setMacKeysForTest(value) {
	mac = value;
}

/**
 * Combos whose Cmd form macOS takes before the page sees it (Cmd+Space = Spotlight, Cmd+Option+D =
 * show/hide the Dock). comboOf matches the real Control key too, so the Mac label keeps `Ctrl`.
 */
const MAC_KEEPS_CTRL = new Set(['Ctrl+Space', 'Ctrl+Alt+D']);

/** @param {string} combo one combo, modifiers joined by + @param {string} sep */
function macCombo(combo, sep = '+') {
	const keepCtrl = MAC_KEEPS_CTRL.has(combo.split(sep).join('+'));
	return combo.replace(/\b(Ctrl|ctrl|Alt)\b/g, (m) => (m === 'Alt' ? 'Option' : keepCtrl ? m : m === 'ctrl' ? 'cmd' : 'Cmd'));
}

// Apple's modifier order and glyphs: Control, Option, Shift, Command
/** @type {Record<string, string>} */
const GLYPH = { control: '\u2303', option: '\u2325', shift: '\u21E7', command: '\u2318' };
const APPLE_ORDER = ['control', 'option', 'shift', 'command'];
/** @type {Record<string, string>} */
const MOD = { Ctrl: 'command', ctrl: 'command', Alt: 'option', Shift: 'shift', Meta: 'command', Cmd: 'command' };
// a lower-case word after the modifiers is a gesture or a description (click, drag, wheel, arrow), not a key
const GESTURE = /^[a-z]{2,}$/;

/**
 * A combo as macOS glyphs (`Ctrl+Alt+B` -> `⌥⌘B`), or null when it is not modifiers + a key
 * (a bare modifier, a gesture, a plain key): those keep the words.
 * @param {string} combo
 */
function macGlyphs(combo) {
	const plus = combo.endsWith('++'); // `Ctrl++`: the key is the plus sign
	const parts = (plus ? combo.slice(0, -2) : combo).split('+');
	const key = plus ? '+' : parts.pop();
	if (!key || !parts.length || key in MOD || GESTURE.test(key)) return null;
	const keepCtrl = MAC_KEEPS_CTRL.has([...parts, key].join('+'));
	const mods = new Set();
	for (const p of parts) {
		if (!(p in MOD)) return null;
		mods.add(keepCtrl && /^ctrl$/i.test(p) ? 'control' : MOD[p]);
	}
	return APPLE_ORDER.filter((m) => mods.has(m)).map((m) => GLYPH[m]).join('') + key;
}

// one combo in the words form (Ctrl -> Cmd, Alt -> Option)
/** @param {string} combo */
const macWords = (combo) => macCombo(combo.replace(/\.$/, '')) + (combo.endsWith('.') ? '.' : '');

// a whole label that is one combo (`Ctrl+Shift+S`, `Ctrl++`); no spaces
const WHOLE_COMBO = /^(?:(?:Ctrl|ctrl|Alt|Shift|Meta|Cmd)\+)+\S+$/;
// a combo inside a label: like COMBO_IN_TEXT, and a Shift-led run counts when a key follows it
const COMBO_IN_LABEL = /\b(?:(?:Ctrl|ctrl|Alt)\b(?:[+](?:Ctrl|Alt|Shift)\b)*(?:\+[^\s,;:)·—"'`]+)?|Shift(?:[+](?:Ctrl|Alt)\b)*\+[^\s,;:)·—"'`]+)/g;

/**
 * A LABEL (a registry combo, a menu-row hint, a tooltip such as `Save (Ctrl+S)`): on a Mac every combo
 * in it reads as macOS glyphs (`⌘S`, `⇧⌘Z`, `⌃Space`); a bare modifier or a gesture keeps the words
 * (`Cmd+click`, `hold Option`). Unchanged elsewhere.
 * @template {string | null | undefined} T @param {T} combo @returns {T}
 */
export function keyLabel(combo) {
	if (!combo || !isMacKeys() || typeof combo !== 'string') return combo;
	if (WHOLE_COMBO.test(combo)) return /** @type {T} */ (macGlyphs(combo) ?? macCombo(combo));
	if (/\b[Cc]md\b|\u2318/.test(combo)) return combo; // written for both platforms
	if (!/\b(?:Ctrl|ctrl|Alt|Shift)\b/.test(combo)) return combo;
	return /** @type {T} */ (combo.replace(COMBO_IN_LABEL, (m) => {
		const dot = m.endsWith('.') && m.length > 1 && !m.endsWith('+.') ? '.' : '';
		const c = dot ? m.slice(0, -1) : m;
		return (macGlyphs(c) ?? macWords(c)) + dot;
	}));
}

// ---- a touch screen has no Esc ----
const ESC = /\bEsc(ape)?\b/;
const touchFirst = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/**
 * A hint without its Esc on a touch screen: `… (Esc cancels)`, `… · Esc to stop` and `Esc cancels.` go, `Esc or ✓ to finish`
 * keeps the other way. Every such place has a button of its own. Unchanged anywhere else, and where nothing would be left.
 * @template T @param {T} text @param {boolean} [touch] @returns {T}
 */
export function noEsc(text, touch = undefined) {
	if (typeof text !== 'string' || !ESC.test(text) || !(touch ?? touchFirst())) return text;
	const cap = (/** @type {string} */ s) => s.charAt(0).toUpperCase() + s.slice(1);
	const out = text
		.replace(/\b(?:[Pp]ress )?Esc or (?:the )?(\S)/g, (_m, c, at) => (at === 0 || /[.!?] $/.test(text.slice(0, at)) ? c.toUpperCase() : c))
		.replace(/\s*\([^()]*\bEsc\b[^()]*\)/g, '')
		.replace(/\b[Pp]ress Esc, |, (?:and )?Esc\b[^,.;]*/g, '')
		.split(/(?<=[.!?]) +/)
		.map((s) => (ESC.test(s) ? cap(s.split(/ · /).filter((p) => !ESC.test(p)).join(' · ')) : s))
		.filter(Boolean)
		.join(' ');
	return /** @type {T} */ (/** @type {unknown} */ (out || text));
}

/** how the person ends Play here, for the AI to say */
export const endPlayWords = () => (touchFirst() ? 'tap the X that ends Play' : 'press Esc');

// a modifier run (`Ctrl`, `Ctrl+Alt`, `Ctrl+Shift`), optionally followed by +key (a key ends at
// space or punctuation that closes a phrase); `Ctrl-click`, `hold Alt` and `Ctrl A` match the run alone.
// Lower-case `ctrl` ("ctrl-click for several") reads `cmd`; lower-case `alt` is left alone (alt text).
const COMBO_IN_TEXT = /\b(?:Ctrl|ctrl|Alt)\b(?:[+](?:Ctrl|Alt|Shift)\b)*(?:\+[^\s,;:)·—"'`]+)?/g;

/**
 * PROSE that names keys ("Ctrl+click adds", "hold Alt to preview", "Ctrl+Z brings them back"): every
 * combo in it gets the Mac WORDS on a Mac (Cmd, Option). Text that already names Cmd / ⌘ is left alone
 * (it was written for both). Unchanged elsewhere.
 * @template {string | null | undefined} T @param {T} text @returns {T}
 */
export function keyText(text) {
	text = noEsc(text);
	if (!text || !isMacKeys() || typeof text !== 'string') return text;
	if (/\b[Cc]md\b|\u2318/.test(text)) return text;
	return /** @type {T} */ (text.replace(COMBO_IN_TEXT, macWords));
}

/**
 * A short HINT (a menu-row hint such as `⇧⌘S`) split into its leading modifier glyphs and the rest, so the
 * glyphs can sit in the UI sans stack: in the mono stack the fallback ⌘ draws smaller than the letter.
 * Off a Mac the label has no glyphs and the whole of it comes back as `rest`.
 * @param {string | null | undefined} label @returns {{ glyphs: string, rest: string }}
 */
export function keyGlyphRun(label) {
	const s = String(label ?? '');
	const n = s.match(/^[⌃⌥⇧⌘]*/)?.[0].length ?? 0;
	return { glyphs: s.slice(0, n), rest: s.slice(n) };
}

/**
 * mac-shortcut-labels-4: THE one renderer of a shortcut HINT's text, as an attachment on the element that shows it
 * (`<span class="ctx-hint" {@attach keyHint(keyLabel(combo))}></span>`, the element left empty). On a Mac the
 * leading glyph run goes in a `.key-glyphs` span (the global rule in styles/ui.utilities.css sets it in the UI sans
 * stack: the mono stack's fallback ⌘ draws smaller than the letter); the rest stays in the element's own font.
 * Off a Mac nothing is split: the element holds the same single text node it always did. An attachment, not a
 * component, so it lives in this zero-import leaf every caller already loads (a component was a chunk file of its
 * own, over the export file ceiling). Text only, never markup.
 * @param {string | null | undefined} label @returns {(el: Element) => void}
 */
export function keyHint(label) {
	return (el) => {
		const { glyphs, rest } = isMacKeys() ? keyGlyphRun(label) : { glyphs: '', rest: String(label ?? '') };
		el.textContent = rest;
		if (glyphs) {
			const span = el.ownerDocument.createElement('span');
			span.className = 'key-glyphs';
			span.textContent = glyphs;
			el.prepend(span);
		}
	};
}
