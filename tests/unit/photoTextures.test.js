// @ts-nocheck — ad hoc fixtures (the checkJs rule for test fixtures)
// gaps-kits: six CC0 photo textures in one bundled atlas, named in set_material's pattern list (works offline)
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { photoTexture, PHOTO_TEXTURES, PHOTO_ATLAS, PHOTO_TILE, patternCanvas } from '../../src/lib/ai/worldToolsCore.js';

describe('photo textures (CC0, offline)', () => {
	it('the six asked for, each its own cell of a 3 x 2 atlas', () => {
		expect(Object.keys(PHOTO_TEXTURES).sort()).toEqual(['cast-concrete', 'cobbles', 'floor-tiles', 'old-planks', 'plaster', 'thatch']);
		const cells = new Set(Object.keys(PHOTO_TEXTURES).map((n) => { const p = photoTexture(n); return p.x + ',' + p.y; }));
		expect(cells.size).toBe(6);
		expect(photoTexture({ name: ' Floor-Tiles ' })).toMatchObject({ name: 'floor-tiles', x: 2 * PHOTO_TILE, y: PHOTO_TILE, size: PHOTO_TILE });
		expect(photoTexture('wood')).toBe(null);
	});
	it('the atlas ships in static/, is small, and is a WebP of 3 x 2 tiles', () => {
		const file = path.join(__dirname, '../../static', PHOTO_ATLAS);
		const buf = fs.readFileSync(file);
		expect(buf.length).toBeLessThan(300 * 1024);
		expect(buf.subarray(0, 4).toString()).toBe('RIFF');
		expect(buf.subarray(8, 12).toString()).toBe('WEBP');
		// VP8 (lossy) frame header: width/height 14 bits each after the start code
		const at = buf.indexOf(Buffer.from([0x9d, 0x01, 0x2a]));
		expect(at).toBeGreaterThan(0);
		expect(buf.readUInt16LE(at + 3) & 0x3fff).toBe(3 * PHOTO_TILE);
		expect(buf.readUInt16LE(at + 5) & 0x3fff).toBe(2 * PHOTO_TILE);
	});
	it('an unknown pattern name lists the photos too', () => {
		expect(patternCanvas('glitter').error).toMatch(/cobbles, plaster, thatch/);
	});
});
