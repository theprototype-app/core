import { describe, it, expect } from 'vitest';
import { rawTheme } from './helpers/cssTokens.js';
import { cleanTokenValue, cleanThemeTokens, cleanThemeList, tokenType, MAX_TOKEN_VALUE_CHARS } from '../../src/lib/themeTokenValues.js';
import { THEME_TOKENS } from '../../src/lib/themes.js';
import { validateSettingsFile, FORMAT } from '../../src/lib/settings/settingsFile.js';

// A custom theme's values are data from a file: each is kept only when it is of its token's
// type. One row per type, the never-list, every built-in theme's own values, and a fuzz row.

const ok = (/** @type {string} */ t, /** @type {string[]} */ vals) => {
	for (const v of vals) expect(cleanTokenValue(t, v), `${t}: ${v}`).toBe(v.trim());
};
const bad = (/** @type {string} */ t, /** @type {any[]} */ vals) => {
	for (const v of vals) expect(cleanTokenValue(t, v), `${t}: ${String(v)}`).toBeNull();
};

describe('theme token values', () => {
	it('token types follow the name', () => {
		expect(tokenType('--surface')).toBe('colour');
		expect(tokenType('--surface-rgb')).toBe('triplet');
		expect(tokenType('--font-ui')).toBe('font');
		expect(tokenType('--radius-m')).toBe('length');
		expect(tokenType('--opacity-off')).toBe('number');
		// every token a theme file may carry today is a colour or a triplet
		for (const t of THEME_TOKENS) expect(['colour', 'triplet']).toContain(tokenType(t));
	});

	it('colour: hex, names, colour functions', () => {
		ok('--surface', [
			'#fff', '#ffff', '#12ab9F', '#12ab9f80', 'red', 'transparent', 'currentColor', ' rebeccapurple ',
			'rgb(1, 2, 3)', 'rgb(1 2 3 / 0.5)', 'rgba(0, 0, 0, .4)', 'hsl(210 40% 50%)', 'hsla(210, 40%, 50%, 0.3)',
			'oklch(70% 0.1 200)', 'oklab(0.5 -0.1 0.1 / 50%)', 'lab(50 10 -10)', 'lch(50 10 10)', 'hwb(20 10% 10%)',
			'color(display-p3 1 0 0)', 'color-mix(in srgb, #224466 35%, transparent)',
			'color-mix(in srgb, rgb(1 2 3) 62%, rgb(4 5 6 / 0.5))', 'light-dark(#fff, #000)',
			'var(--accent)', 'var(--accent, #6c7cff)', 'color-mix(in srgb, var(--accent, #6c7cff) 40%, var(--surface, #111))'
		]);
		bad('--surface', [
			'', ' ', '#12', '#12345', '#ggg', '12px', '1 2 3', 'rgb(1, 2, 3) url(x)', 'rgb(1,2,3) rgb(1,2,3)', 'rgb(1, 2, 3',
			'rgb(1, 2, 3))', '(1)', 'red blue', 'x'.repeat(25), 'calc(1px)', 'linear-gradient(red, blue)',
			'rgb(rgb(rgb(rgb(rgb(1)))))', 'foo(1)', 'rgb (1 2 3)', 'no-such-name', 42, null, undefined, {}, ['#fff']
		]);
	});

	it('triplet: three numbers for rgb(var(--x-rgb) / a)', () => {
		ok('--surface-rgb', ['1 2 3', '238 240 243', '1, 2, 3', '1,2,3', '12.5 0 255']);
		bad('--surface-rgb', ['1 2', '1 2 3 4', '1 2 3 / 0.5', '#fff', 'red', '1 2 3)', '1 2 3), url(x', '1111 2 3', '-1 2 3']);
	});

	it('length: one number with a unit', () => {
		ok('--radius-m', ['0', '4px', '0.5rem', '.5em', '-2px', '50%', '10vh']);
		bad('--radius-m', ['4 px', '4px 4px', 'calc(1px + 1px)', 'px', '4q', '1e9px', 'red', '4px;']);
	});

	it('number: one plain number', () => {
		ok('--opacity-off', ['0', '1', '0.45', '.5', '-1', '600']);
		bad('--opacity-off', ['1px', '50%', '1 2', '1e3', 'NaN', 'Infinity', '0x10']);
	});

	it('font: generic families and quoted names', () => {
		ok('--font-ui', ['system-ui', 'monospace', "'Press Start 2P', ui-monospace, monospace", '"Inter", sans-serif', "ui-monospace, 'Cascadia Mono', 'Courier New', monospace"]);
		bad('--font-ui', ['Inter', 'Comic Sans MS', "'a", "'a\"", "'x', url(y)", "'" + 'a'.repeat(41) + "'", "''", "'a/b'", "'a', ", 'local(x)']);
	});

	it('never, whatever the type: addresses, strings, escapes, at-rules', () => {
		const never = [
			'url(https://example.test/a.png)', 'URL(https://example.test/a)', 'url("//example.test/a")', 'url(data:image/png;base64,AAAA)',
			'u\\72l(https://example.test)', '\\75rl(x)', 'ur\\l(x)', 'image-set("https://example.test/a" 1x)', '-webkit-image-set(url(x) 1x)',
			'image(x)', 'cross-fade(url(a), url(b))', 'element(#x)', 'src(x)', 'paint(x)', 'attr(href)', 'env(x)',
			'@import "https://example.test/a.css"', '@import url(x)', 'expression(alert(1))', 'javascript:alert(1)',
			'red; background: url(x)', 'red} body{background:url(x)', 'red /* x */', '#fff url(x)', 'rgb(1,2,3) , url(x)',
			'var(--x, url(https://example.test))', 'color-mix(in srgb, url(x), red)', 'red\n', 'r\u0000ed', 'red ', '<style>', '"https://example.test"',
			"'x'", 'red !important', 'https://example.test', '//example.test/x', 'x'.repeat(MAX_TOKEN_VALUE_CHARS + 1)
		];
		for (const t of ['--surface', '--surface-rgb', '--radius-m', '--opacity-off', '--font-ui']) {
			for (const v of never) if (!(t === '--font-ui' && v === "'x'")) expect(cleanTokenValue(t, v), `${t}: ${JSON.stringify(v)}`).toBeNull();
		}
	});

	it('every built-in theme value of a theme-file token passes (an exported theme loads back)', () => {
		let seen = 0;
		for (const theme of ['dark', 'light', 'green', 'bit8', 'contrast']) {
			const raw = rawTheme(theme);
			for (const t of THEME_TOKENS) {
				const v = raw.get(t);
				if (v === undefined) continue;
				seen++;
				expect(cleanTokenValue(t, v), `${theme} ${t}: ${v}`).toBe(v.trim());
			}
		}
		expect(seen).toBeGreaterThan(200);
	});

	it('fuzz: nothing that passes can carry an address, a string, an escape or a second declaration', () => {
		const pieces = [
			'url(', 'URL(', 'image-set(', '@import ', 'expression(', '\\', '"', "'", ';', '}', '{', ':', '//', '/*', '*/', '\n', '\u0000',
			'https', 'example.test', 'rgb(', 'rgba(', 'var(', 'color-mix(', 'in srgb', ')', '(', ',', ' ', '/', '#', 'fff', '12', '0.5', '%', 'px',
			'red', 'transparent', '--accent', 'u', 'r', 'l', '-', '.', 'data', 'attr(', 'env(', 'calc(', 'monospace', '!important', '<', '>', '@'
		];
		// a fixed seed: the row is the same on every run
		let seed = 0x2f6e2b1;
		const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
		const tokens = ['--surface', '--surface-rgb', '--radius-m', '--opacity-off', '--font-ui'];
		const bases = [
			'#12ab9f', 'rgb(1, 2, 3)', 'rgb(1 2 3 / 0.5)', 'color-mix(in srgb, #224466 35%, transparent)', 'var(--accent, #6c7cff)',
			'color-mix(in srgb, rgb(1 2 3) 62%, var(--surface, #111))', '238 240 243', '4px', '0.45', "'Press Start 2P', ui-monospace, monospace"
		];
		let passed = 0;
		let calls = 0;
		for (let i = 0; i < 60000; i++) {
			// half from pieces alone, half a good value with pieces put in at random places
			let v = i % 2 ? '' : bases[Math.floor(rnd() * bases.length)];
			const n = i % 2 ? 1 + Math.floor(rnd() * 7) : Math.floor(rnd() * 3);
			for (let j = 0; j < n; j++) {
				const at = Math.floor(rnd() * (v.length + 1));
				v = v.slice(0, at) + pieces[Math.floor(rnd() * pieces.length)] + v.slice(at);
			}
			const t = tokens[i % tokens.length];
			const out = cleanTokenValue(t, v);
			if (out === null) continue;
			passed++;
			if (out.includes("(")) calls++;
			expect(out, `${t}: ${JSON.stringify(v)}`).not.toMatch(/[\;{}@<>!:\u0000-\u001f]|\/\/|\/\*/);
			if (t !== '--font-ui') expect(out).not.toMatch(/["']/);
			// every function a passing value calls is a colour function
			for (const m of out.matchAll(/([a-z-]*)\(/gi)) expect(['rgb', 'rgba', 'var', 'color-mix']).toContain(m[1].toLowerCase());
		}
		expect(passed).toBeGreaterThan(2000); // the row is not vacuous:
		expect(calls).toBeGreaterThan(1000); // and it reaches the function forms
	});

	it('a theme keeps its good values and names the ones left out', () => {
		const r = cleanThemeTokens({ '--surface': '#111', '--text': 'url(https://example.test/t)', '--accent': 7, '--bogus': 'url(x)', '--surface-rgb': '1 2 3' }, THEME_TOKENS);
		expect(r.tokens).toEqual({ '--surface': '#111', '--surface-rgb': '1 2 3' });
		expect(r.dropped).toEqual(['--text', '--accent']);
		expect(cleanThemeTokens(null, THEME_TOKENS)).toEqual({ tokens: {}, dropped: [] });
		expect(cleanThemeTokens(['#fff'], THEME_TOKENS)).toEqual({ tokens: {}, dropped: [] });
	});

	it('a saved list: non-themes go, bad values go, the rest stays', () => {
		const r = cleanThemeList(
			[
				{ id: 'custom-1', name: 'A', tokens: { '--surface': '#111', '--text': 'url(https://example.test/t)' } },
				{ id: 'custom-2', name: 'n'.repeat(90), tokens: { '--accent': 'image-set("https://example.test/a" 1x)' } },
				{ id: 'bad id"]', name: 'B', tokens: { '--surface': '#111' } },
				{ id: 'custom-3', tokens: 'x' },
				null,
				'x'
			],
			THEME_TOKENS
		);
		expect(r.dropped).toBe(2);
		expect(r.list).toEqual([
			{ id: 'custom-1', name: 'A', tokens: { '--surface': '#111' } },
			{ id: 'custom-2', name: 'n'.repeat(60), tokens: {} },
			{ id: 'custom-3', name: 'custom-3', tokens: {} }
		]);
		expect(cleanThemeList('x', THEME_TOKENS)).toEqual({ list: [], dropped: 0 });
	});

	it('settings file: a theme value that is not a colour is left out, with a note', () => {
		const themes = [{ id: 'custom-9', name: 'From a file', tokens: { '--surface': '#101010', '--text': 'url(https://example.test/t.png)', '--accent': '#ff0' } }];
		const text = JSON.stringify({ format: FORMAT, version: 1, app: '1.96.0', sections: { interface: { customThemes: JSON.stringify(themes), theme: 'custom-9' } } });
		const r = /** @type {any} */ (validateSettingsFile(text, { appVersion: '1.96.0' }));
		expect(r.ok).toBe(true);
		const sec = Object.values(r.file.sections).find((/** @type {any} */ s) => 'customThemes' in s);
		expect(JSON.parse(sec.customThemes)).toEqual([{ id: 'custom-9', name: 'From a file', tokens: { '--surface': '#101010', '--accent': '#ff0' } }]);
		expect(JSON.stringify(r.file)).not.toContain('example.test');
		expect(r.notes.join('\n')).toMatch(/1 custom theme value is not a colour: left out\./);
		// a clean file: no note; a value that is not a list: no themes
		const clean = /** @type {any} */ (validateSettingsFile(text.replace('url(https://example.test/t.png)', '#eee'), { appVersion: '1.96.0' }));
		expect(clean.notes.join('\n')).not.toMatch(/custom theme/);
		const junk = /** @type {any} */ (validateSettingsFile(JSON.stringify({ format: FORMAT, version: 1, app: '1.96.0', sections: { interface: { customThemes: '{"a":1}' } } }), { appVersion: '1.96.0' }));
		expect(Object.values(junk.file.sections).find((/** @type {any} */ s) => 'customThemes' in s).customThemes).toBe('[]');
	});
});
