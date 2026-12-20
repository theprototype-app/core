// 116: a kit readme is a stranger's text. These rows hold the two rules: no markup ever
// comes out of it, and a link goes to an https address or is not a link.
import { describe, it, expect } from 'vitest';
import { parseReadme, renderReadme, readmeHref, README_MAX } from '../../src/lib/community/libraryReadme.js';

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

const ALLOWED = new Set(['#frag', '#text', 'p', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'blockquote', 'hr', 'pre', 'code', 'strong', 'em', 's', 'a']);

describe('readmeHref', () => {
	it('takes https addresses only', () => {
		expect(readmeHref('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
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
		expect(readmeHref('HTTPS://EXAMPLE.com')).toBe('https://example.com/');
		expect(readmeHref('https://bücher.example/')).toBe('https://xn--bcher-kva.example/');
	});
});

describe('readme vectors', () => {
	it('markup in a readme is text, never an element', () => {
		const vectors = [
			'<script>alert(1)</script>',
			'<img src=x onerror=alert(1)>',
			'<a href="javascript:alert(1)">x</a>',
			'<iframe srcdoc="<script>1</script>"></iframe>',
			'<svg onload=alert(1)>',
			'# <b onmouseover=x>title</b>',
			'- <style>*{display:none}</style>',
			'> <form action=https://e.example><input name=p></form>',
			'`<script>1</script>`',
			'**<img src=x onerror=1>**',
			'![pic](https://example.com/a.png)',
			'&lt;script&gt; &#x3C;script&#x3E;',
			'```\n<script>alert(1)</script>\n```'
		];
		for (const v of vectors) {
			const nodes = dom(v);
			for (const n of nodes) expect(ALLOWED.has(n.tag), `${v} -> ${n.tag}`).toBe(true);
			for (const n of nodes) for (const k of Object.keys(n.attrs || {})) expect(['href', 'target', 'rel', 'title']).toContain(k);
		}
		expect(text('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
		expect(text('&lt;b&gt;')).toBe('&lt;b&gt;');
	});
	it('a link that is not https is its label as text', () => {
		for (const target of ['javascript:alert(1)', 'http://example.com', 'data:text/html,x', 'mailto:a@example.com', '//example.com', 'https://u:p@example.com'])
			expect(links(`see [here](${target}) now`), target).toEqual([]);
		expect(text('see [here](javascript:alert) now')).toBe('see here now');
	});
	it('an https link opens in a new tab, tells no referrer, and shows its real target', () => {
		const [a] = links('[bank.example](https://other.example/path)');
		expect(a.attrs).toEqual({
			href: 'https://other.example/path',
			target: '_blank',
			rel: 'noopener noreferrer nofollow',
			title: 'https://other.example/path'
		});
		expect(a.textContent).toBe('bank.example');
	});
	it('the renderer checks a link again, whatever made the token', () => {
		const forged = [{ t: 'p', spans: [{ t: 'a', v: 'x', href: 'javascript:alert(1)' }, { t: 'script', v: 'y' }] }];
		const nodes = flat(renderReadme(/** @type {any} */ (forged), fakeDoc()));
		expect(nodes.filter((n) => n.tag === 'a')).toEqual([]);
		for (const n of nodes) expect(ALLOWED.has(n.tag), n.tag).toBe(true);
		expect(flat(renderReadme(/** @type {any} */ ([{ t: 'h', level: 99, spans: [] }, { t: 'constructor', spans: [] }]), fakeDoc())).map((n) => n.tag)).toEqual(['#frag', 'h6', 'p']);
	});
	it('reads the dialect: headings, lists, quote, rule, spans, fenced code', () => {
		const md = '# Title\n\nSome **bold** and *soft* and `code` and ~~old~~.\n\n- one\n- two\n\n1. first\n2. second\n\n> said\n\n---\n\n```js\nconst a = "**not bold**";\n# not a heading\n```\nafter';
		const tags = dom(md).map((n) => n.tag).filter((t) => t !== '#text');
		expect(tags).toEqual(['#frag', 'h3', 'p', 'strong', 'em', 'code', 's', 'ul', 'li', 'li', 'ol', 'li', 'li', 'blockquote', 'hr', 'pre', 'code', 'p']);
		const pre = dom(md).find((n) => n.tag === 'pre');
		expect(pre.kids[0].textContent).toBe('const a = "**not bold**";\n# not a heading');
	});
	it('an open fence stays code to the end', () => {
		const nodes = dom('intro\n```\n[x](https://example.com)\n# h');
		expect(nodes.filter((n) => n.tag === 'a' || n.tag === 'h3')).toEqual([]);
		expect(nodes.find((n) => n.tag === 'code').textContent).toBe('[x](https://example.com)\n# h');
	});
	it('is bounded and never throws', () => {
		expect(parseReadme('a'.repeat(README_MAX * 3)).map((b) => b.spans[0].v.length).reduce((a, b) => a + b, 0)).toBe(README_MAX);
		expect(parseReadme('- x\n'.repeat(50000)).length).toBeLessThanOrEqual(600);
		for (const odd of [null, undefined, 7, {}, [], '\u0000', '['.repeat(5000), '*'.repeat(5000), '[a]('.repeat(2000)]) expect(() => renderReadme(parseReadme(odd), fakeDoc())).not.toThrow();
		const t0 = Date.now();
		parseReadme(('[' + 'a'.repeat(200) + '](' + 'b'.repeat(200)).repeat(40));
		parseReadme('`'.repeat(README_MAX));
		parseReadme('**a'.repeat(6000));
		expect(Date.now() - t0).toBeLessThan(2000);
	});
	it('keeps all the text of long prose', () => {
		const md = Array.from({ length: 30 }, (_, i) => `para ${i} ` + 'w '.repeat(250)).join('\n\n');
		const blocks = parseReadme(md);
		expect(blocks.length).toBe(30);
		expect(blocks[29].spans[0].v.startsWith('para 29 ')).toBe(true);
	});
});
