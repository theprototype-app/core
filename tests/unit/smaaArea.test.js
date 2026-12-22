// @ts-nocheck -- fixture test over the installed package
// boot-diet: SMAA's 67 KB lookup picture leaves the boot. Pins the split against the installed postprocessing and
// runs both places that load the picture: the same picture arrives, through the import.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { splitSmaaArea, VIRTUAL } = createRequire(import.meta.url)('../../scripts/smaa-area.cjs');
const source = readFileSync(new URL('../../node_modules/postprocessing/build/index.js', import.meta.url), 'utf8');

describe('the SMAA lookup picture', () => {
	it('leaves the module, whole, and nothing else does', () => {
		const res = splitSmaaArea(source);
		expect(res).not.toBeNull();
		const picture = JSON.parse(res.picture);
		expect(picture.length).toBeGreaterThan(60000);
		expect(Buffer.from(picture.split(',')[1], 'base64').subarray(1, 4).toString()).toBe('PNG');
		expect(res.code).not.toContain(picture.slice(0, 200));
		expect(res.code).toContain('var searchImageDataURL_default = "data:image/png');
		expect(source.length - res.code.length).toBeGreaterThan(66000);
	});

	it('reaches the image through the import, in both places', async () => {
		const res = splitSmaaArea(source);
		const uses = res.code.split('\n').filter((line) => line.includes(VIRTUAL));
		expect(uses).toHaveLength(2);
		for (const line of uses) {
			const areaImage = {};
			const run = new Function('areaImage', 'load', `return ${line.trim().replace(/import\(/, 'load(')}`);
			await run(areaImage, async (id) => (id === VIRTUAL ? { default: 'the picture' } : {}));
			expect(areaImage.src).toBe('the picture');
		}
	});

	it('refuses a package whose lines moved', () => {
		expect(splitSmaaArea(source.replace('areaImage.src = areaImageDataURL_default;', ''))).toBeNull();
		expect(splitSmaaArea(source.replace('var areaImageDataURL_default', 'var renamed'))).toBeNull();
	});
});
