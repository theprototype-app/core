// @ts-nocheck (test doubles are loose on purpose)
// 116: a kit readme is a stranger's text. These rows hold the two rules: no markup ever
// comes out of it, and a link goes to an https address or is not a link.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { parseReadme, renderReadme, readmeHref, README_MAX } from '../../src/lib/community/libraryReadme.js';

// the SHARED vectors: the community pages' copy of the parser runs the same file
/** @type {{name: string, md: string, blocks: any[]}[]} */
const VECTORS = JSON.parse(fs.readFileSync(new URL('./fixtures/readme-vectors.json', import.meta.url), 'utf8'));

/** A stand-in document: records what was built, has no innerHTML at all. */
function fakeDoc() {
	/** @param {string} tag */
	const el = (tag) => ({
		tag,
		/** @type {Record<string, string>} */ attrs: {},
		/** @type {any[]} */ kids: [],
		textContent: '',
		/** @param {string} k @param {string} v */
		setAttribute(k, v) {
			this.attrs[k] = v;
		},
		/** @param {any} c */
		appendChild(c) {
			this.kids.push(c);
		},
		set innerHTML(_v) {
			throw new Error('innerHTML written');
		},
		set outerHTML(_v) {
			throw new Error('outerHTML written');
		},
		insertAdjacentHTML() {
			throw new Error('insertAdjacentHTML called');
		}
	});
	return {
		createElement: el,
		createDocumentFragment: () => el('#frag'),
		/** @param {string} v */
		createTextNode: (v) => ({ tag: '#text', textContent: v, kids: [] })
	};
}
/** @param {any} node @returns {any[]} */
const flat = (node) => [node, ...node.kids.flatMap(flat)];
/** @param {string} md */
const dom = (md) => flat(renderReadme(parseReadme(md), fakeDoc()));
/** @param {string} md */
const links = (md) => dom(md).filter((n) => n.tag === 'a');
/** @param {string} md */
const text = (md) =>
	dom(md)
		.filter((n) => !n.kids.length)
		.map((n) => n.textContent)
		.join('|');

const ALLOWED = new Set(['#frag', '#text', 'p', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'pre', 'code', 'strong', 'em', 'a']);

describe('readmeHref', () => {
	it('takes https addresses only', () => {
		expect(readmeHref('https://example.com/a?b=1#c')).toEqual({ href: 'https://example.com/a?b=1#c', host: 'example.com' });
		for (const bad of [
			'http://example.com',
			'javascript:alert(1)',
			'JaVaScRiPt:alert(1)',
			'java\tscript:alert(1)',
			' javascript:alert(1)',
			'data:text/html,<script>1</script>',
			'vbscript:x',
			'blob:https://example.com/1',
			'file:///etc/hosts',
			'mailto:a@example.com',
			'//example.com',
			'/local',
			'#frag',
			'https://',
			'https:example.com',
			'https://user:pw@example.com',
			'https://good.example@bad.example/',
			'',
			null,
			{ toString: () => 'https://example.com' },
			'https://example.com/' + 'a'.repeat(2100)
		])
			expect(readmeHref(bad), String(bad)).toBe(null);
	});
	it('gives back the address the browser will open', () => {
		expect(readmeHref('HTTPS://EXAMPLE.com:8443')).toEqual({ href: 'https://example.com:8443/', host: 'example.com:8443' });
		expect(readmeHref('https://b\u00fccher.example/')?.host).toBe('xn--bcher-kva.example');
	});
});

describe('readme vectors (shared file)', () => {
	it('has the rows the plan names', () => {
		expect(VECTORS.length).toBeGreaterThanOrEqual(30);
	});
	for (const v of VECTORS) {
		it(`tokens: ${v.name}`, () => {
			expect(parseReadme(v.md)).toEqual(v.blocks);
		});
		it(`dom: ${v.name}`, () => {
			const nodes = dom(v.md);
			for (const n of nodes) {
				expect(ALLOWED.has(n.tag), `element ${n.tag}`).toBe(true);
				const keys = Object.keys(n.attrs || {});
				if (n.tag === 'a') {
					expect(keys.sort()).toEqual(['href', 'rel', 'target']);
					expect(n.attrs.rel).toBe('nofollow ugc noopener');
					expect(n.attrs.target).toBe('_blank');
					expect(new URL(n.attrs.href).protocol).toBe('https:');
					expect(n.attrs.href).toBe(new URL(n.attrs.href).href);
				} else expect(keys).toEqual([]);
			}
			// every character of prose is still there as text (nothing was eaten as markup)
			// outside a link target, a tag that was typed is still there to read
			for (const piece of v.md.replace(/\]\([^)\s]*\)/g, '').match(/<[a-z!][^>]*>/gi) || []) expect(text(v.md)).toContain(piece);
		});
	}
});

describe('readme renderer', () => {
	it('a link that is not https is its label as text', () => {
		for (const target of ['javascript:alert', 'http://example.com', 'data:text/html,x', 'mailto:a@example.com', '//example.com', 'https://u:p@example.com'])
			expect(links(`see [here](${target}) now`), target).toEqual([]);
		expect(text('see [here](javascript:alert) now')).toBe('see here now');
	});
	it('an https link opens in a new tab and is followed by its real host', () => {
		const nodes = dom('[https://bank.example](https://other.example/path)');
		const at = nodes.findIndex((n) => n.tag === 'a');
		expect(nodes[at].attrs).toEqual({ href: 'https://other.example/path', target: '_blank', rel: 'nofollow ugc noopener' });
		expect(nodes[at].textContent).toBe('https://bank.example');
		expect(nodes[at + 1]).toMatchObject({ tag: '#text', textContent: ' (other.example)' });
	});
	it('checks a link again and builds no element it does not know, whatever made the tokens', () => {
		const forged = [
			{ t: 'p', spans: [{ t: 'a', v: 'x', href: 'javascript:alert(1)', host: 'example.com' }, { t: 'script', v: 'y' }, { t: '__proto__', v: 'z' }, null] },
			{ t: 'h', level: 99, spans: [] },
			{ t: 'constructor', spans: 7 },
			{ t: 'script', text: 'x' },
			null
		];
		const nodes = flat(renderReadme(/** @type {any} */ (forged), fakeDoc()));
		expect(nodes.filter((n) => n.tag === 'a')).toEqual([]);
		expect(nodes.map((n) => n.tag).filter((t) => t !== '#text')).toEqual(['#frag', 'p', 'h5', 'p', 'p', 'p']);
	});
	it('groups list items and keeps fenced code whole', () => {
		const md = VECTORS.find((v) => v.name === 'dialect')?.md ?? '';
		const tags = dom(md + '\n\n```\nx\n```').map((n) => n.tag).filter((t) => t !== '#text');
		expect(tags).toEqual(['#frag', 'h3', 'p', 'strong', 'em', 'code', 'ul', 'li', 'li', 'ol', 'li', 'li', 'h4', 'h5', 'p', 'pre', 'code']);
	});
	it('is bounded and never throws', () => {
		expect(parseReadme('a'.repeat(README_MAX * 3))[0].spans[0].v.length).toBe(README_MAX);
		expect(parseReadme('- x\n'.repeat(50000)).length).toBeLessThanOrEqual(600);
		for (const odd of [null, undefined, 7, {}, [], '\u0000', '['.repeat(5000), '*'.repeat(5000), '[a]('.repeat(2000)]) expect(() => renderReadme(parseReadme(odd), fakeDoc())).not.toThrow();
		const t0 = performance.now();
		parseReadme(('[' + 'a'.repeat(200) + '](' + 'b'.repeat(200)).repeat(40));
		parseReadme('`'.repeat(README_MAX));
		parseReadme('**a'.repeat(6000));
		parseReadme('_'.repeat(README_MAX));
		parseReadme('[' .repeat(README_MAX));
		expect(performance.now() - t0).toBeLessThan(600);
	});
});
