// keyboard-nav: THE COMMAND PALETTE'S MODES. A leaf (imports nothing), so which mode a typed
// string means, and what Tab does to it, are provable without a browser.
// The mode IS the text's first character: '>' commands, '@' objects, '#' files, anything else
// searches objects and files together. Tab cycles by swapping that character.

/** in Tab order */
export const PALETTE_MODES = Object.freeze([
	{ id: 'commands', prefix: '>', label: 'Commands', placeholder: 'Search tools, windows, menus and settings…', hint: 'commands' },
	{ id: 'all', prefix: '', label: 'All', placeholder: 'Search objects and files…', hint: '' },
	{ id: 'objects', prefix: '@', label: 'Objects', placeholder: 'Search objects in the scene…', hint: 'objects' },
	{ id: 'files', prefix: '#', label: 'Files', placeholder: 'Search files in the Explorer…', hint: 'files' }
]);

/** @param {string} id */
export function modeInfo(id) {
	return PALETTE_MODES.find((m) => m.id === id) ?? PALETTE_MODES[0];
}

/** @param {string} text @returns {{mode: string, query: string}} */
export function parsePaletteText(text) {
	const s = String(text ?? '');
	const hit = PALETTE_MODES.find((m) => m.prefix && s.startsWith(m.prefix));
	return hit ? { mode: hit.id, query: s.slice(1) } : { mode: 'all', query: s };
}

/** the palette opens with '>' typed: '@' or '#' typed straight after it takes its place @param {string} text */
export function tidyPaletteText(text) {
	return /^>[@#]/.test(text) ? text.slice(1) : text;
}

/** the same search, in another mode @param {string} text @param {string} id */
export function textInMode(text, id) {
	return modeInfo(id).prefix + parsePaletteText(text).query;
}

/** @param {string} id @param {1 | -1} step */
export function nextMode(id, step) {
	const at = PALETTE_MODES.findIndex((m) => m.id === id);
	return PALETTE_MODES[(at + step + PALETTE_MODES.length) % PALETTE_MODES.length].id;
}
