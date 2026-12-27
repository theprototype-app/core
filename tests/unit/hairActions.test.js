// @ts-nocheck: plain fixtures
// A look (Silky, Coarse ..) changes how hair shines and nothing the person set about how it hangs and moves.
import { describe, it, expect, vi } from 'vitest';
import { HAIR_DEFAULTS, HAIR_PRESETS } from '../../src/lib/hair/hairCore.js';

const o = vi.hoisted(() => ({ userData: {} }));
vi.mock('../../src/lib/water/waterActions.js', async (real) => ({ ...(await real()), objectOf: () => o, writeObjectKey: (_, key, v) => ((o.userData[key] = v), true) }));
import { setObjectHair } from '../../src/lib/hair/hairActions.js';

describe('a look on hair that was set by hand', () => {
	it('keeps every number that is not of the look', () => {
		const mine = { length: 1.7, density: 0.4, curl: 0.6, hold: 0.2, volume: 0.7, cover: 0.6, comb: 'parted', collide: 'off', sway: 0.9, over: 0.1, soaked: 0.8, spring: 0.9, map: 'h1.AAAA', glitter: 'h1.BBBB', color: '#112233', along: 'down' };
		setObjectHair('x', mine);
		setObjectHair('x', { preset: 'silky' });
		expect(o.userData.hair).toMatchObject(mine);
		expect(o.userData.hair.shine).toBe(HAIR_PRESETS.find((p) => p.value === 'silky').hair.shine);
		// a number that is new in the record is the look's or it is kept: decide which
		const look = ['shine', 'spread', 'shift', 'tint', 'strands', 'variation', 'soft', 'clump'];
		expect(Object.keys(HAIR_DEFAULTS).filter((k) => !look.includes(k) && !(k in mine))).toEqual(['things']);
	});
});
