import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { localList } from './localList.js';
import { cleanTokenValue, cleanThemeTokens, cleanThemeList } from './themeTokenValues';

// UI themes (phase 89): a theme is a token block on :root[data-theme] (see
// styles/theme.css) — strictly LOCAL chrome, never replicated. 'light' also
// drops the tailwind .dark class so flowbite renders its native light look;
// every other theme keeps .dark as the base and remaps the palette via tokens.
// The viewport (scene background/grid) stays with the replicated environment.
//
// Phase 149: custom themes. A custom theme is the same token set, applied at
// runtime as INLINE overrides on :root (there is no CSS block for it) under a
// non-dark/non-light data-theme so it inherits the "exotic" utility remaps.
// Custom themes persist in localStorage and are exportable/importable as
// .theme.json files.

export const THEMES = [
	{ id: 'dark', name: 'Dark' },
	{ id: 'light', name: 'Light' },
	{ id: 'green', name: 'Green console' },
	{ id: 'bit8', name: '8-bit' },
	{ id: 'contrast', name: 'High contrast' }
];

// 38 R2: the redesign's own keys (styles/tokens.css). DERIVED ones are computed from the
// theme's base colours in a custom theme, so an EXPORT leaves them out unless the theme set
// them itself — otherwise editing --accent in the file would leave a frozen copy of the old
// accent in --accent-soft, --badge-bg … .
export const REDESIGN_TOKENS = [
	'--bg-app',
	'--surface-1',
	'--surface-inset',
	'--border-strong',
	'--border-input',
	'--text-muted',
	'--text-faint',
	'--accent-soft',
	'--accent-muted',
	'--segment-on',
	'--accent-soft-text',
	'--accent-text',
	'--live',
	'--on-live',
	'--speaking',
	'--warn-text',
	'--danger',
	'--on-danger',
	'--badge-bg',
	'--badge-text',
	'--control-off',
	'--knob',
	'--axis-x',
	'--axis-y',
	'--axis-z',
	'--surface-hover',
	'--surface-active',
	'--scrim'
];
export const DERIVED_TOKENS = [
	'--bg-app',
	'--surface-1',
	'--surface-inset',
	'--border-strong',
	'--border-input',
	'--text-muted',
	'--text-faint',
	'--accent-soft',
	'--accent-muted',
	'--segment-on',
	'--accent-soft-text',
	'--accent-text',
	'--warn-text',
	'--badge-bg',
	'--badge-text',
	'--control-off',
	'--surface-hover',
	'--surface-active',
	// 53 A2: the status fills follow the theme's inks
	'--status-good',
	'--status-warn',
	'--status-bad'
];

// the full token set a theme file carries (semantic + 146 dropdown + 148 scrollbar + 38)
export const THEME_TOKENS = [
	'--surface-deep',
	'--surface-deep-rgb',
	'--surface',
	'--surface-rgb',
	'--surface-2',
	'--surface-3',
	'--field',
	'--hover',
	'--text',
	'--text-2',
	'--muted',
	'--border',
	'--accent',
	'--accent-2',
	'--dropdown-bg',
	'--dropdown-text',
	'--dropdown-hover',
	'--dropdown-border',
	'--dropdown-accent',
	'--scrollbar-track',
	'--scrollbar-thumb',
	'--scrollbar-thumb-hover',
	// icon-system L4: semantic icon colors (older .theme.json files may omit
	// these — usages fall back to the :root defaults in theme.css)
	'--icon-folder',
	'--icon-image',
	'--icon-audio',
	'--icon-doc',
	'--icon-object',
	'--icon-prefab',
	'--icon-danger',
	// 36 U9: amber for a load that is stuck or retrying
	'--icon-warning',
	// 18-C4: the duotone TOOL-icon accent (what a tool changes). A custom theme
	// that omits it falls through :root and then --accent, so old .theme.json
	// files still get a coherent icon set.
	'--icon-accent',
	// 36 U1: state ink + the filled-accent pair (theme.css "READABLE STATE INK"). A custom
	// theme that omits them falls back to the :root (dark) values.
	'--ink-bad',
	'--ink-warn',
	'--ink-good',
	'--accent-fill',
	'--on-accent',
	// 53 A2: the status FILLS (dots, marks). Derived from the inks above unless a theme sets them.
	'--status-good',
	'--status-warn',
	'--status-bad',
	// 38 R2: the redesign tokens (styles/tokens.css, SPEC §1). A custom theme may set any of
	// them; one that does not DERIVES them from the legacy keys above (tokens.css "EXOTIC +
	// CUSTOM"), so every .theme.json written before 38 keeps restyling the redesigned UI.
	// (--text/--text-2/--border/--accent/--surface-2 are already listed: same names.)
	...REDESIGN_TOKENS
];

/** the saved list is data too (a settings file can write it): only values of the token's type come back
 * (themeTokenValues.js), and the cleaned list is what gets saved. A row that is right stays the same object
 * @param {any[]} rows */
function cleanThemes(rows) {
	const { list, dropped } = cleanThemeList(rows, THEME_TOKENS);
	if (dropped) console.warn(`[themes] ${dropped} saved theme value${dropped === 1 ? '' : 's'} left out: not a colour`);
	const was = new Map(rows.map((r) => [r.id, r]));
	return list.map((t) => (JSON.stringify(t) === JSON.stringify(was.get(t.id)) ? was.get(t.id) : t));
}

/** One list for every tab (localList.js). A theme another tab removed cannot stay on here */
export const customThemes = /** @type {ReturnType<typeof localList<any>>} */ (localList({
	key: 'customThemes',
	clean: cleanThemes,
	onRemote: () => {
		const id = get(theme);
		if (!id.startsWith('custom-') || get(customThemes).some((t) => t.id === id)) return;
		const chosen = safeStorage.getItem('theme'); // what that tab turned to
		theme.set(chosen && chosen !== id ? chosen : 'dark');
	}
}));

// must be initialized BEFORE the theme subscriber so a persisted custom id resolves on load
export const theme = writable(
	typeof localStorage !== 'undefined' ? safeStorage.getItem('theme') ?? 'dark' : 'dark'
);

/** Apply a theme id — built-in (CSS block) or custom (inline token overrides). @param {string} id */
function applyTheme(id) {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	// always clear any previous inline token overrides first
	THEME_TOKENS.forEach((token) => root.style.removeProperty(token));
	const custom = get(customThemes).find((/** @type {any} */ t) => t.id === id);
	if (custom) {
		root.dataset.theme = id; // non-dark/non-light -> inherits the exotic remaps
		root.classList.toggle('dark', true);
		for (const [token, value] of Object.entries(custom.tokens ?? {})) {
			const v = THEME_TOKENS.includes(token) ? cleanTokenValue(token, value) : null;
			if (v !== null) root.style.setProperty(token, v);
		}
	} else {
		root.dataset.theme = id;
		root.classList.toggle('dark', id !== 'light');
	}
}

theme.subscribe((id) => {
	applyTheme(id);
	// only a choice made HERE is stored: another tab's change of the list below must not write this tab's theme over its
	if (typeof document !== 'undefined' && safeStorage.getItem('theme') !== id) safeStorage.setItem('theme', id);
});
// re-apply when the active custom theme's tokens change (edit/import overwrite)
customThemes.subscribe(() => applyTheme(get(theme)));

/** Read the active theme's full resolved token set. @returns {Record<string,string>} */
export function activeThemeTokens() {
	const cs = getComputedStyle(document.documentElement);
	/** @type {Record<string,string>} */
	const tokens = {};
	for (const token of THEME_TOKENS) {
		const value = cs.getPropertyValue(token).trim();
		if (value) tokens[token] = value;
	}
	return tokens;
}

/** Human name of the active theme (built-in or custom). @returns {string} */
export function activeThemeName() {
	const id = get(theme);
	const found = [...THEMES, ...get(customThemes)].find((/** @type {any} */ t) => t.id === id);
	return found?.name ?? id;
}

/** Download the ACTIVE theme as an editable .theme.json file (149). */
export function exportActiveTheme() {
	const tokens = activeThemeTokens();
	// 38 R2: derived tokens stay derived (see DERIVED_TOKENS) unless this theme set them
	const own = get(customThemes).find((/** @type {any} */ t) => t.id === get(theme))?.tokens ?? {};
	for (const token of DERIVED_TOKENS) if (!(token in own)) delete tokens[token];
	const payload = {
		name: activeThemeName() + ' (copy)',
		tokens
	};
	const json = JSON.stringify(payload, null, 2);
	const blob = new Blob([json], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = (activeThemeName() || 'theme').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() + '.theme.json';
	a.click();
	URL.revokeObjectURL(url);
}

/**
 * Validate + register a parsed theme object. Returns the new id or null on
 * failure. A value that is not of its token's type (a colour) is left out; report.dropped
 * names those tokens. @param {any} data @param {{dropped?: string[]}} [report] @returns {string | null}
 */
export function registerCustomTheme(data, report) {
	if (!data || typeof data !== 'object' || typeof data.name !== 'string' || typeof data.tokens !== 'object')
		return null;
	// keep only known tokens; a file with none is junk
	const { tokens, dropped } = cleanThemeTokens(data.tokens, THEME_TOKENS);
	if (report) report.dropped = dropped;
	if (Object.keys(tokens).length === 0) return null;
	const id = 'custom-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); // two tabs may add at the same moment
	customThemes.update((list) => [...list, { id, name: data.name.slice(0, 60), tokens }]);
	theme.set(id); // apply immediately
	return id;
}

/** Read a .theme.json File and register it. @param {File} file @param {{dropped?: string[]}} [report] @returns {Promise<string|null>} */
export async function importThemeFile(file, report) {
	try {
		const text = await file.text();
		return registerCustomTheme(JSON.parse(text), report);
	} catch {
		return null;
	}
}

/** Remove a custom theme; if it was active, fall back to Dark. @param {string} id */
export function removeCustomTheme(id) {
	customThemes.update((list) => list.filter((/** @type {any} */ t) => t.id !== id));
	if (get(theme) === id) theme.set('dark');
}
