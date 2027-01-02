// Roadmap 114 (lane 114-settings-map): every Settings row has ONE explicit AI tier (the owner's approved map,
// https://claude.ai/artifact/PoKECKKNJXvadQuYBKXVMz: 117 ask once / 21 prepare / 37 never / 7 read + 6 agent rows).
import { describe, it, expect, beforeEach } from 'vitest';
import { PREFS, SETTINGS_MAP, SETTINGS_TIERS, findSetting, neverSurface, closestSettings, settingSections } from '../../src/lib/ai/prefsCore.js';
import { showTool, showToolResetForTest, allowKey } from '../../src/lib/ai/showTool.js';
import { GRANT_KINDS, GRANTS_KEY } from '../../src/lib/ai/showGrants.js';
import { personAskDebug } from '../../src/lib/ai/personAsk.js';
import { safeStorage } from '../../src/lib/safeStorage';

/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const pref = (/** @type {any} */ args) => showTool(shaped('preference', args), { by: 'Claude' });

beforeEach(() => {
	showToolResetForTest();
	for (const k of GRANT_KINDS) safeStorage.removeItem(allowKey(k));
	safeStorage.removeItem(GRANTS_KEY);
});

describe('114: the one tier table', () => {
	// play-hud-options (6 Dec): +2 rows on the Touch controls page (r182 Show the exit button, r183 Show the centre dot),
	// both ask once like every row of that page; the approved 182 keep their ids and tiers
	it('186 Settings rows + 6 agent rows, tiers exactly as approved', () => {
		const settings = SETTINGS_MAP.filter((r) => r.id.startsWith('r'));
		const agent = SETTINGS_MAP.filter((r) => r.id.startsWith('a'));
		expect(settings.length).toBe(186);
		expect(agent.length).toBe(6);
		expect(settings.map((r) => r.id).sort((a, b) => +a.slice(1) - +b.slice(1))).toEqual(Array.from({ length: 186 }, (_, i) => 'r' + i));
		// the approved 182 in the page's order; the new rows sit on their own page
		expect(settings.map((r) => r.id).filter((id) => +id.slice(1) < 182)).toEqual(Array.from({ length: 182 }, (_, i) => 'r' + i));
		/** @type {Record<string, number>} */
		const n = {};
		for (const r of settings) n[r.tier] = (n[r.tier] ?? 0) + 1;
		expect(n).toEqual({ ask: 119, prepare: 21, never: 39, read: 7 }); // r184 + r185: the menu style and its file, the person only
		// agent-tooling-l2 (d): the count per tier is printed (a red run shows where a row moved) and the whole map is pinned too
		/** @type {Record<string, number>} */
		const all = {};
		for (const r of SETTINGS_MAP) all[r.tier] = (all[r.tier] ?? 0) + 1;
		console.log('tier counts: settings ' + JSON.stringify(n) + ', whole map ' + JSON.stringify(all));
		expect(Object.keys(all).every((t) => SETTINGS_TIERS.includes(/** @type {any} */ (t)))).toBe(true);
		expect(Object.values(all).reduce((x, y) => x + y, 0)).toBe(192);
		expect(all).toEqual({ ask: 121, free: 2, never: 41, prepare: 21, read: 7 }); // the 6 agent rows: 2 ask, 2 never, 2 free
		expect(SETTINGS_MAP.filter((r) => r.id === 'r182' || r.id === 'r183').map((r) => [r.section, r.label, r.tier, r.pref ?? ''])).toEqual([
			['Touch controls', 'Show the exit button', 'ask', ''],
			['Touch controls', 'Show the centre dot', 'ask', '']
		]);
		expect(agent.map((r) => r.id + ':' + r.tier)).toEqual(['a1:ask', 'a2:free', 'a3:free', 'a4:ask', 'a5:never', 'a6:never']);
		for (const r of SETTINGS_MAP) expect(SETTINGS_TIERS, r.id).toContain(r.tier);
	});
	it('names are unique; every never row carries its reason; every bound row is linked or kept', () => {
		const names = SETTINGS_MAP.map((r) => r.name);
		expect(new Set(names).size).toBe(names.length);
		for (const r of SETTINGS_MAP) if (r.tier === 'never') expect(r.reason, r.id).toMatch(/\w{4}/);
		const linked = SETTINGS_MAP.filter((r) => r.pref).map((r) => r.pref);
		expect(linked.length).toBe(16);
		for (const p of linked) expect(PREFS.map((x) => x.name), p).toContain(p);
		for (const r of SETTINGS_MAP.filter((x) => x.pref)) expect(r.tier, r.id).toBe('ask');
	});
	it('no row is refused only by absence: the VR comfort rows are explicit never, with the reason', () => {
		for (const label of ['Turning', 'Snap angle', 'Smooth speed', 'Teleport', 'Flying', 'Stance', 'Height']) {
			const r = findSetting(label);
			expect(r?.tier, label).toBe('never');
			expect(r?.reason, label).toMatch(/motion comfort/);
		}
	});
	it('the pace preset and camera speed stay never (owner\'s pace rule)', () => {
		expect(findSetting('Screen pace preset (Calm / Normal / Tour)')?.tier).toBe('never');
		expect(findSetting('Camera motion speed')?.tier).toBe('never');
	});
});

describe('114: the three NEVER regex false positives', () => {
	it('Share materials is ask once, not sharing', () => {
		expect(neverSurface('Share materials')).toBe('');
		expect(findSetting('Share materials')?.tier).toBe('ask');
	});
	it('Peer hands is ask once, not connection', () => {
		expect(neverSurface('Peer hands')).toBe('');
		expect(findSetting('peer_hands')?.tier).toBe('ask');
	});
	it('Include VR button is ask once, not safety', () => {
		expect(neverSurface('Include VR button')).toBe('');
		expect(findSetting('Include VR button')?.tier).toBe('ask');
	});
	it('the regexes still name what is not a row', () => {
		expect(neverSurface('VR comfort')).toContain('safety');
		expect(neverSurface('sharing')).toContain('sharing');
		expect(neverSurface('relay')).toContain('connect');
	});
});

describe('114: show {preference} answers by tier', () => {
	it('a never row is refused by name with its reason, and nothing is asked', async () => {
		const before = personAskDebug().asked;
		for (const name of ['Turning', 'Toasts in drawer only', 'Connected apps', 'Diagnostics', 'Delete without asking']) {
			const r = await pref({ name, value: true });
			expect(r, name).toMatchObject({ refused: true, never: true, tier: 'never' });
			expect(r.error, name).toMatch(/never/);
		}
		expect(personAskDebug().asked).toBe(before);
	});
	it('a prepare row: prepare is not on yet, the person changes it in Settings', async () => {
		const r = await pref({ name: 'Autosave', value: false });
		expect(r).toMatchObject({ refused: true, tier: 'prepare' });
		expect(r.error).toMatch(/prepare is not on yet: the person changes this in Settings/);
		expect(r.error).toMatch(/nothing changed/);
	});
	it('a read row never changes; reading it names the tier', async () => {
		const w = await pref({ name: 'Version', value: '2' });
		expect(w).toMatchObject({ refused: true, tier: 'read' });
		const r = await pref({ name: 'Storage used' });
		expect(r.preference).toMatchObject({ name: 'storage_used', tier: 'read' });
	});
	it('an ask-once row with no binding yet says so; a bound one still asks once', async () => {
		const r = await pref({ name: 'Theme', value: 'dark' });
		expect(r).toMatchObject({ refused: true, tier: 'ask' });
		expect(r.error).toMatch(/nothing changed/);
		const ask = await pref({ name: 'Two-finger pan', value: false });
		expect(ask.needsConfirm).toBe(true);
	});
	// play-hud-options: the person's own Play display choices are listed with their tier; an app cannot change them
	it('the exit button and centre dot rows are listed, and a change is refused (ask once, not bound)', async () => {
		const before = personAskDebug().asked;
		for (const name of ['Show the exit button', 'show_the_centre_dot', 'touch_show_exit', 'play_centre_dot']) {
			const r = await pref({ name, value: false });
			expect(r, name).toMatchObject({ refused: true, tier: 'ask' });
			expect(r.error, name).toMatch(/Settings > Touch controls; nothing changed/);
		}
		expect(personAskDebug().asked).toBe(before);
		const page = await pref({ name: 'Touch controls' });
		expect(page.items.filter((/** @type {any} */ i) => i.name === 'touch_show_exit' || i.name === 'play_centre_dot')).toEqual([
			{ name: 'touch_show_exit', label: 'Show the exit button', tier: 'ask' },
			{ name: 'play_centre_dot', label: 'Show the centre dot', tier: 'ask' }
		]);
	});
	it('a Settings page name lists its rows with their tiers', async () => {
		const r = await pref({ name: 'Export' });
		expect(r.count).toBe(7);
		expect(r.items.find((/** @type {any} */ i) => i.name === 'include_vr_button')).toMatchObject({ tier: 'ask' });
	});
});

describe('114: "no such preference" names the 5 closest rows + the group names', () => {
	it('closestSettings gives 5, the nearest first', () => {
		const c = closestSettings('gamepad stick');
		expect(c.length).toBe(5);
		expect(c.slice(0, 3).map((x) => x.name)).toContain('gamepad_swap_sticks');
		expect(closestSettings('shadow')[0].name).toBe('shadow_quality');
	});
	it('the answer is small: 5 rows and the page names, never the whole list', async () => {
		const r = await pref({ name: 'shadowz', value: 'low' });
		expect(r).toMatchObject({ refused: true });
		expect(r.closest.length).toBe(5);
		expect(r.closest[0]).toMatchObject({ name: 'shadow_quality', tier: 'ask' });
		expect(r.groups).toEqual(settingSections());
		expect(r.preferences).toBeUndefined();
		expect(JSON.stringify(r).length).toBeLessThan(1200);
	});
});
