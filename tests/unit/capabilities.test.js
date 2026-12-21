// 116: the capability table has a row for every host op, api name, behaviour context member and kit piece.
// The names are read from the SOURCE of the files that define them, so a new op or piece is red here until
// someone gives it a verdict for foreign code.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CAPABILITIES, CAPS, capabilityRow, verdictFor, capOf, foreignMay, OFFICIAL_ENGINE_KEY } from '../../src/lib/sandbox/capabilities.js';

const src = (/** @type {string} */ p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

/** the lines of the block that opens on the first line matching `open`, up to the line that closes it at the same indent
 * @param {string} text @param {RegExp} open */
function block(text, open) {
	const lines = text.split('\n');
	const at = lines.findIndex((/** @type {string} */ l) => open.test(l));
	if (at < 0) throw new Error('block not found: ' + open);
	const indent = /^\t*/.exec(lines[at])?.[0] ?? '';
	const end = lines.findIndex((/** @type {string} */ l, /** @type {number} */ i) => i > at && (l.startsWith(indent + '}') || l.startsWith(indent + ']') || l.startsWith(indent + ')')));
	if (end < 0) throw new Error('unclosed block: ' + open);
	return lines.slice(at + 1, end).join('\n');
}

/** the keys of an object literal written one member per line at `tabs` tabs of indent
 * @param {string} body @param {number} tabs */
function keysOf(body, tabs) {
	const re = new RegExp('^\\t{' + tabs + '}(?:async |get )?([A-Za-z_$][\\w$]*)\\s*(?::|\\(|,|$)', 'gm');
	// `__proto__: null` makes the table a plain lookup with no inherited names: not a member
	return [...new Set([...body.matchAll(re)].map((m) => m[1]))].filter((k) => k !== '__proto__');
}

const scriptsSrc = src('src/lib/sandbox/scripts.js');
const behavioursSrc = src('src/lib/sandbox/behaviours.js');
const NAMES = {
	script: keysOf(block(scriptsSrc, /^const ops = \{/), 1),
	scriptApi: keysOf(block(src('src/lib/flowRuntime.js'), /^export function scriptApi\(/), 2),
	behaviourOps: keysOf(block(behavioursSrc, /^\t\t\t\{$/), 4),
	ctx: keysOf(block(src('src/lib/behaviours/core.js'), /^\t\tconst ctx = \{/), 3),
	pieces: [...block(src('src/lib/kit/index.js'), /^export const KIT_PIECES = \[/).matchAll(/name: '([a-z]+)'/g)].map((m) => m[1]),
	hud: keysOf(block(src('src/lib/sandbox/hud.js'), /^const ops = \{/), 1),
	panel: keysOf(block(src('src/lib/sandbox/panels.js'), /^const ops = \{/), 1)
};

describe('the scans find what the code defines', () => {
	it('reads the known names (a scan that finds nothing proves nothing)', () => {
		expect(NAMES.script).toEqual(expect.arrayContaining(['bones', 'ik', 'ud', 'mat', 'api']));
		expect(NAMES.scriptApi).toEqual(expect.arrayContaining(['version', 'self', 'raycast', 'keys', 'spawn']));
		expect(NAMES.behaviourOps).toEqual(expect.arrayContaining(['ctx', 'kit', 'kitShape']));
		expect(NAMES.ctx).toEqual(expect.arrayContaining(['after', 'me', 'players', 'find', 'findAll', 'emit']));
		expect(NAMES.pieces).toEqual(expect.arrayContaining(['rules', 'score', 'levels', 'mover']));
		expect(NAMES.pieces.length).toBeGreaterThanOrEqual(10);
		expect(NAMES.hud).toContain('measure');
		expect(NAMES.panel).toEqual(expect.arrayContaining(['find', 'selected']));
	});
});

describe('every op and piece has a row', () => {
	const expected = [
		...NAMES.script.map((n) => 'script.' + n),
		...NAMES.scriptApi.map((n) => 'script.api.' + n),
		...NAMES.behaviourOps.map((n) => 'behaviour.' + n),
		...NAMES.ctx.map((n) => 'behaviour.ctx.' + n),
		...NAMES.pieces.map((n) => 'kit.' + n),
		...NAMES.hud.map((n) => 'hud.' + n),
		...NAMES.panel.map((n) => 'panel.' + n),
		'hfn'
	];
	it.each(expected)('%s', (key) => {
		expect(capabilityRow(key), 'no row for ' + key + ' in src/lib/sandbox/capabilities.js').not.toBeNull();
	});
	it('has no row for a name that no longer exists', () => {
		const known = new Set([...expected, 'kit.storage', 'hud.render', OFFICIAL_ENGINE_KEY]);
		const stale = Object.keys(CAPABILITIES).filter((k) => !k.startsWith('none.') && !known.has(k));
		expect(stale).toEqual([]);
	});
});

describe('verdicts', () => {
	it('every row is well formed', () => {
		const caps = new Set(/** @type {string[]} */ (Object.values(CAPS)));
		// each row's reason is the comment after it in the source (kept out of the play boot)
		const why = new Map();
		for (const m of src('src/lib/sandbox/capabilities.js').matchAll(/^\t\t'?([\w.]+)'?: (?:allow|cap|refuse)\([^)]*\),? \/\/ (.+)$/gm)) why.set(m[1], m[2]);
		for (const [key, r] of Object.entries(CAPABILITIES)) {
			expect(['allow', 'cap', 'refuse'], key).toContain(r.foreign);
			expect(why.get(key)?.trim().length ?? 0, key + ' has a reason comment').toBeGreaterThan(3);
			if (r.foreign === 'cap') expect(caps.has(r.cap ?? ''), key + ' names a known cap').toBe(true);
			else expect(r.cap, key).toBeUndefined();
			expect(Object.isFrozen(r), key).toBe(true);
		}
		expect(Object.isFrozen(CAPABILITIES)).toBe(true);
	});
	it('no default allow: a name without a row is refused for foreign code', () => {
		expect(verdictFor('script.api.fetch', true)).toBe('refuse');
		expect(verdictFor('nothing', true)).toBe('refuse');
		expect(foreignMay('script.api.fetch')).toBe(false);
	});
	it('prototype-chain names are not rows', () => {
		for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
			expect(capabilityRow(k), k).toBeNull();
			expect(verdictFor(k, true), k).toBe('refuse');
			expect(capOf(k), k).toBe('');
		}
	});
	it('code made here keeps what it has', () => {
		expect(verdictFor('script.api.keys', false)).toBe('allow');
		expect(verdictFor('behaviour.ctx.players', false)).toBe('allow');
	});
	it('the rows the plan names', () => {
		expect(verdictFor('behaviour.ctx.me', true)).toBe('cap');
		expect(capOf('behaviour.ctx.me')).toBe(CAPS.session);
		expect(capOf('behaviour.ctx.players')).toBe(CAPS.session);
		expect(capOf('panel.find')).toBe(CAPS.panelAllow);
		expect(capOf('kit.storage')).toBe(CAPS.storage);
		expect(capOf('hud.render')).toBe(CAPS.play);
		expect(capOf('script.api.keys')).toBe(CAPS.play);
		for (const k of ['account', 'files', 'network', 'clipboard', 'panels', 'input', 'settings', 'ai']) expect(verdictFor('none.' + k, true), k).toBe('refuse');
	});
});
