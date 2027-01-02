// @ts-nocheck: real files through the container edit
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import sharp from 'sharp';
import { slimModelBytes } from '../../src/lib/rigSlim.js';
import { unpackGlb, packGlb, addKtx2Fallback, imageBytes } from '../../src/lib/gltfOptimize/glbPost.js';

const knight = () => new Uint8Array(fs.readFileSync('static/avatars/knight.glb'));
const resize = async (pictures, side) =>
	Promise.all(
		pictures.map(async (p) => {
			const meta = await sharp(p.bytes).metadata();
			if (Math.max(meta.width, meta.height) <= side) return { id: p.id, plain: null, plainMime: p.mime };
			return { id: p.id, plain: new Uint8Array(await sharp(p.bytes).resize(side, side, { fit: 'inside' }).png().toBuffer()), plainMime: 'image/png' };
		})
	);
const accessorBytes = ({ json, bin }) =>
	json.accessors.map((a) => {
		const v = json.bufferViews[a.bufferView];
		return Buffer.from(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)).toString('base64');
	});
async function noise(side) {
	const raw = Buffer.alloc(side * side * 3);
	for (let i = 0, x = 1; i < raw.length; i++) raw[i] = (x = (x * 48271) % 2147483647) & 255;
	return new Uint8Array(await sharp(raw, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer());
}
/** the knight with its FIRST picture replaced in the middle of the file */
async function bigKnight(side) {
	const { json, bin } = unpackGlb(knight());
	const picture = await noise(side);
	const start = Math.ceil(picture.length / 8) * 8;
	const out = new Uint8Array(start + bin.length);
	out.set(picture);
	out.set(bin, start);
	for (const v of json.bufferViews) v.byteOffset = (v.byteOffset ?? 0) + start;
	json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: picture.length });
	json.images[0] = { mimeType: 'image/png', bufferView: json.bufferViews.length - 1 };
	return packGlb(json, out);
}

describe('slimModelBytes on a real rig', () => {
	it('keeps every clip of an animated file byte for byte', async () => {
		const { json, bin } = unpackGlb(new Uint8Array(fs.readFileSync('static/avatars/clips.glb')));
		expect(json.animations.length).toBeGreaterThan(0);
		// the picture goes FIRST, so cutting it moves every clip's bytes
		const picture = await noise(2048);
		const start = Math.ceil(picture.length / 8) * 8;
		const out = new Uint8Array(start + bin.length);
		out.set(picture);
		out.set(bin, start);
		for (const v of json.bufferViews) v.byteOffset = (v.byteOffset ?? 0) + start;
		json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: picture.length });
		json.images = [{ mimeType: 'image/png', bufferView: json.bufferViews.length - 1 }];
		json.textures = [{ source: 0 }];
		const big = packGlb(json, out);
		const slim = await slimModelBytes(big, big.byteLength - 4 * 1024 * 1024, resize);
		expect(slim?.side).toBe(1024);
		const a = unpackGlb(big);
		const b = unpackGlb(slim.bytes);
		expect(b.json.animations).toEqual(a.json.animations);
		expect(accessorBytes(b)).toEqual(accessorBytes(a));
	});

	it('changes the pictures only: every accessor, node, skin and clip is byte for byte the same', async () => {
		const big = await bigKnight(2048);
		const limit = 6 * 1024 * 1024;
		const out = await slimModelBytes(big, limit, resize);
		expect(out.side).toBe(1024);
		expect(out.bytes.byteLength).toBeLessThanOrEqual(limit);
		const a = unpackGlb(big);
		const b = unpackGlb(out.bytes);
		expect(accessorBytes(b)).toEqual(accessorBytes(a));
		for (const key of ['nodes', 'skins', 'animations', 'meshes', 'materials', 'accessors', 'scenes', 'textures']) expect(b.json[key]).toEqual(a.json[key]);
		for (const v of b.json.bufferViews) expect((v.byteOffset ?? 0) % 4).toBe(0);
		expect((await sharp(imageBytes(b.json, b.bin, 0)).metadata()).width).toBe(1024);
	});

	it('drops the KTX2 twins first, and keeps the pictures at their size when that is enough', async () => {
		const { json, bin } = unpackGlb(knight());
		const was = Buffer.from(imageBytes(json, bin, 0)).toString('base64');
		const twin = addKtx2Fallback(json, bin, new Map([[0, new Uint8Array(8 * 1024 * 1024)]]));
		const big = packGlb(twin.json, twin.bin);
		const out = await slimModelBytes(big, 6 * 1024 * 1024, () => { throw new Error('not needed'); });
		const b = unpackGlb(out.bytes);
		expect(out.side).toBe(0);
		expect(Buffer.from(imageBytes(b.json, b.bin, 0)).toString('base64')).toBe(was);
		expect(JSON.stringify(b.json)).not.toMatch(/KHR_texture_basisu|ktx2/);
		expect(accessorBytes(b)).toEqual(accessorBytes(unpackGlb(big)));
	});

	it('keeps a picture whose alpha is data, and resizes one whose alpha means see-through', async () => {
		const withAlpha = async (p, side) => (await resize(p, side)).map((r) => ({ ...r, alpha: true }));
		const big = await bigKnight(2048);
		expect(await slimModelBytes(big, 6 * 1024 * 1024, withAlpha)).toBe(null);
		const { json, bin } = unpackGlb(big);
		for (const m of json.materials) m.alphaMode = 'MASK';
		expect((await slimModelBytes(packGlb(json, bin), 6 * 1024 * 1024, withAlpha))?.side).toBe(1024);
	});

	it('leaves alone a file with no picture to shrink', async () => {
		expect(await slimModelBytes(new Uint8Array(100), 10, resize)).toBe(null);
		expect(await slimModelBytes(knight(), 10, async (p) => p.map((x) => ({ id: x.id, plain: null, plainMime: x.mime })))).toBe(null);
	});
});
