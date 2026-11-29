import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import notices from '../../scripts/third-party-notices.cjs';
import { licencesText, README_OWNERSHIP_LINE } from '../../src/lib/export/exportCore.js';

// 109 row 3 — an exported zip carries LICENSES.txt: the engine's MIT text, then the third-party notices as plain
// text (the same list Settings ▸ Third-party licences shows). The built-app proof is e2e export-licences.

const ENGINE = fs.readFileSync('LICENSE', 'utf8');
const list = notices.collectNotices();
const thirdParty = notices.renderText(list, { version: '9.9.9' });

describe('109 row 3: third-party notices as text', () => {
	it('names every component with its licence and its text', () => {
		for (const n of list) expect(thirdParty).toContain(`${n.name} ${n.version}\nLicence: ${n.license}`);
		const three = list.find((n) => n.name === 'three');
		expect(three?.text).toBeTruthy();
		expect(thirdParty).toContain(/** @type {string} */ (three?.text));
		expect(thirdParty).toMatch(/^Third-party licences — theprototype\.app 9\.9\.9/);
	});

	it('keeps the libheif-js LGPL note', () => {
		expect(thirdParty).toMatch(/libheif-js .* \(LGPL-3\.0\) decodes HEIC/);
		expect(thirdParty).toMatch(/GNU LESSER GENERAL PUBLIC LICENSE/);
	});

	it('writeNotices writes the .txt beside the page', () => {
		const dir = fs.mkdtempSync(`${process.env.TMPDIR || '/tmp'}/tp-notices-`);
		notices.writeNotices(dir, { version: '9.9.9' });
		expect(fs.readFileSync(`${dir}/third-party-notices.txt`, 'utf8')).toBe(thirdParty);
		fs.rmSync(dir, { recursive: true, force: true });
	});
});

describe('109 row 3: LICENSES.txt', () => {
	const text = licencesText({ engine: ENGINE, thirdParty, version: '9.9.9' });

	it('starts with the engine licence: the MIT text and its copyright line', () => {
		expect(ENGINE).toMatch(/^MIT License\n\nCopyright \(c\) 2024-2026 AlexZ005 and contributors\n/);
		expect(text).toContain(ENGINE.trim());
		expect(text).toContain(README_OWNERSHIP_LINE);
		expect(text).toContain('theprototype engine 9.9.9');
		expect(text).toMatch(/TRADEMARKS\.md/);
		expect(text.indexOf('Permission is hereby granted')).toBeLessThan(text.indexOf('Third-party software in the engine'));
	});

	it('then carries the third-party notices whole', () => {
		expect(text).toContain(thirdParty.trim());
	});

	it('without the notices it still has the engine text and says where the list is', () => {
		const bare = licencesText({ engine: ENGINE });
		expect(bare).toContain(ENGINE.trim());
		expect(bare).toContain('https://theprototype.app/third-party-notices.html');
	});

	it('the README line is the one the roadmap wrote', () => {
		expect(README_OWNERSHIP_LINE).toBe('Your game belongs to you; the engine inside is MIT.');
	});
});
