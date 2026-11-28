// @ts-nocheck — fixtures and mocks
// A link from a file or another participant is a link only when it is a plain https URL; everything else stays words.
import { describe, it, expect } from 'vitest';
import { httpsUrl } from '../../src/lib/safeUrl.js';
import { licenceFromVrmMeta } from '../../src/lib/provenance.js';
import { metaSummary } from '../../src/lib/vrm/vrmRuntime.js';

describe('httpsUrl', () => {
	it('keeps a plain https URL', () => {
		expect(httpsUrl('https://vrm.dev/licenses/1.0/')).toBe('https://vrm.dev/licenses/1.0/');
		expect(httpsUrl('  https://example.com/terms  ')).toBe('https://example.com/terms');
	});
	it('refuses every other scheme and shape', () => {
		for (const v of [
			'javascript:void(0)',
			' JavaScript:void(0)',
			'data:text/html,hi',
			'http://example.com/terms',
			'vbscript:x',
			'file:///tmp/x',
			'custom-app:open',
			'//example.com/terms',
			'https://exa mple.com',
			'https://example.com/"onmouseover',
			'',
			null,
			undefined,
			42,
			{}
		])
			expect(httpsUrl(v)).toBe('');
	});
	it('refuses an over-long URL', () => {
		expect(httpsUrl('https://example.com/' + 'a'.repeat(500))).toBe('');
		expect(httpsUrl('https://example.com/' + 'a'.repeat(50), 30)).toBe('');
	});
});

describe('VRM licence links', () => {
	const v0 = (url) => ({ metaVersion: '0', title: 'T', author: 'A', licenseName: 'Other', otherPermissionUrl: url });
	it('VRM 0.x: a non-https licence URL is kept only as words', () => {
		const m = metaSummary(v0('javascript:void(0)'));
		expect(m.licenseUrl).toBe('');
		expect(m.licenseText).toBe('javascript:void(0)');
		expect(licenceFromVrmMeta(v0('javascript:void(0)')).url).toBeUndefined();
	});
	it('VRM 0.x: an https licence URL stays a link', () => {
		const m = metaSummary(v0('https://example.com/terms'));
		expect(m.licenseUrl).toBe('https://example.com/terms');
		expect(m.licenseText).toBe('');
		expect(licenceFromVrmMeta(v0('https://example.com/terms')).url).toBe('https://example.com/terms');
	});
	it('VRM 1.0: the same rule', () => {
		const m = metaSummary({ metaVersion: '1', name: 'N', authors: [], licenseUrl: 'data:text/html,x' });
		expect(m.licenseUrl).toBe('');
		expect(licenceFromVrmMeta({ metaVersion: '1', licenseUrl: 'data:text/html,x' }).url).toBeUndefined();
	});
});
