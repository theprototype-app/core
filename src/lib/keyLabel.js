// mac-shortcut-labels: THE ONE formatter for shortcut text the user reads (tooltips, titles, menu-row
// hints, the shortcut sheet, Settings ▸ Shortcuts, toasts, hint lines). Zero imports, like keyOf.js.
//
// The registry (shortcuts.js) spells every combo in its canonical `Ctrl+Alt+Shift+K` form and comboOf
// folds Meta into Ctrl, so on a Mac every `Ctrl+…` row ALSO answers Cmd. This file only changes what
// the label SAYS there: `Ctrl` -> `Cmd`, `Alt` -> `Option`. Everywhere else both functions return their
// argument unchanged (the same string, not a copy), so Linux / Windows labels cannot drift.
//
// Text that means the real Control key on a Mac too (the mesh path pick, Ctrl+wheel pinch, voice
// push-to-talk) is simply not passed through here.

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

/**
 * One registry combo for display: `Ctrl+Shift+S` -> `Cmd+Shift+S` on a Mac, unchanged elsewhere.
 * @template {string | null | undefined} T @param {T} combo @returns {T}
 */
export function keyLabel(combo) {
	if (!combo || !isMacKeys()) return combo;
	return /** @type {T} */ (macCombo(combo));
}

// a modifier run (`Ctrl`, `Ctrl+Alt`, `Ctrl+Shift`), optionally followed by +key (a key ends at
// space or punctuation that closes a phrase); `Ctrl-click`, `hold Alt` and `Ctrl A` match the run alone.
// Lower-case `ctrl` ("ctrl-click for several") reads `cmd`; lower-case `alt` is left alone (alt text).
const COMBO_IN_TEXT = /\b(?:Ctrl|ctrl|Alt)\b(?:[+](?:Ctrl|Alt|Shift)\b)*(?:\+[^\s,;:)·—"'`]+)?/g;

/**
 * Free text that names keys ("Save (Ctrl+S)", "Ctrl+click adds", "hold Alt to preview"): every combo
 * in it gets the Mac names on a Mac. Text that already names Cmd / ⌘ is left alone (it was written
 * for both). Unchanged elsewhere.
 * @template {string | null | undefined} T @param {T} text @returns {T}
 */
export function keyText(text) {
	if (!text || !isMacKeys() || typeof text !== 'string') return text;
	if (/\b[Cc]md\b|⌘/.test(text)) return text;
	return /** @type {T} */ (text.replace(COMBO_IN_TEXT, (m) => macCombo(m.replace(/\.$/, '')) + (m.endsWith('.') ? '.' : '')));
}
