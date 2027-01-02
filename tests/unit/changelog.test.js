// The changelog parser shared by the What's new window and Settings ▸ About ▸ What's new.
import { describe, it, expect } from 'vitest';
import { changelogBlocks, changelogReleases } from '../../src/lib/changelog.js';

const MD = `# Changelog
<!-- a maintainer note -->
Intro line.

## 1.26.0 — Settings
### Interface
- one **bold** item
  that wraps
- \`code\` and [a link](https://example.com)

## 1.25.0
Plain paragraph <b>not html</b>.
`;

describe('changelog', () => {
	it('drops comments and the h1, groups by release', () => {
		const { intro, releases } = changelogReleases(MD);
		expect(intro.map((b) => b.kind)).toEqual(['p']);
		expect(releases.map((r) => r.title)).toEqual(['1.26.0 — Settings', '1.25.0']);
		expect(releases[0].body.map((b) => b.kind)).toEqual(['h3', 'ul']);
	});
	it('continues a wrapped bullet and renders the inline subset', () => {
		const ul = changelogReleases(MD).releases[0].body[1];
		expect(ul.items?.[0]).toBe('one <strong>bold</strong> item that wraps');
		expect(ul.items?.[1]).toContain('<code>code</code>');
		expect(ul.items?.[1]).toContain('<a href="https://example.com" target="_blank" rel="noopener">a link</a>');
	});
	it('escapes markup before the inline rules', () => {
		const blocks = changelogBlocks('Plain <b>x</b> & y');
		expect(blocks[0].html).toBe('Plain &lt;b&gt;x&lt;/b&gt; &amp; y');
	});
});

// 78-int PL42: the app shows no emoji, even from older emoji-led entries
describe('changelog quotes', () => {
	it('a quote in a link target cannot close the href', () => {
		const [p] = changelogBlocks('[x](https://a.example/"onmouseover="y)');
		expect(p.html).not.toMatch(/href="[^"]*"\s*onmouseover/);
		expect(p.html).toContain('&quot;');
		const [q] = changelogBlocks("say 'hi' and \"there\"");
		expect(q.html).toBe('say &#39;hi&#39; and &quot;there&quot;');
	});
});

describe('changelog links', () => {
	it('only an https address with a host is a link', () => {
		for (const md of ['[x](http://plain.example/)', '[x](https:evil)', '[x](https:/evil)', '[x](https://)', '[x](javascript:alert)'])
			expect(changelogBlocks(md)[0].html, md).not.toContain('<a ');
		expect(changelogBlocks('[x](https://a.example/?b=1&c=2)')[0].html).toBe('<a href="https://a.example/?b=1&amp;c=2" target="_blank" rel="noopener">x</a>');
	});
	it('hostile input costs little', () => {
		const t0 = performance.now();
		changelogBlocks('['.repeat(60000));
		changelogBlocks('<!--'.repeat(200000));
		expect(performance.now() - t0).toBeLessThan(1500);
		expect(changelogBlocks('a <!-- b --> c <!-- d')[0].html).toBe('a  c &lt;!-- d');
	});
});

describe('changelog emoji', async () => {
	const { changelogBlocks, stripEmoji } = await import('../../src/lib/changelog.js');
	it('drops colour emoji and VS16 pictographs, keeps text glyphs', () => {
		expect(stripEmoji('📸 Pro look')).toBe('Pro look');
		expect(stripEmoji('⚙️ Settings and 🥽 VR')).toBe('Settings and VR');
		expect(stripEmoji('A → B · ✕ · ▶ Play')).toBe('A → B · ✕ · ▶ Play');
	});
	it('the shipped CHANGELOG renders with no emoji', async () => {
		const fs = await import('fs');
		const html = changelogBlocks(fs.readFileSync('CHANGELOG.md', 'utf8')).map((b) => b.html + (b.items ?? []).join(' ')).join('\n');
		expect(html.match(/\p{Emoji_Presentation}|\p{Extended_Pictographic}️/u)).toBe(null);
	});
});
