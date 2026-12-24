// @ts-nocheck - a fixture test: results are asserted non-null by the checks themselves
// 81 X2: the SVG sanitiser (src/lib/svg/svgSanitize.js). The output is BUILT from an allow-list, so the
// checks here are of two kinds: one row per thing that must not come out, and `wellFormedOutput`, an
// independent reader of the output that every accepted file in this suite (the fuzz rows included) passes.
import { describe, test, expect } from 'vitest';
import {
	sanitizeSvg,
	isSanitisedSvg,
	svgBytes,
	SVG_ALLOWED,
	SVG_MAX_BYTES,
	SVG_MAX_PARSED,
	SVG_MAX_ELEMENTS,
	SVG_MAX_EXPANDED,
	SVG_MAX_DEPTH,
	SVG_MAX_REF_DEPTH,
	SVG_MAX_CSS
} from '../../src/lib/svg/svgSanitize.js';
import { checkSvgText } from '../../src/lib/vector/vectorSvgSafety.js';
import { stopwatch } from './cpuTime.js';

const HEAD = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const svg = (body, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${attrs}>${body}</svg>`;
/** what `svg(body)` comes out as when `body` is kept as `kept` */
const out = (kept) => `${HEAD} viewBox="0 0 100 100" width="100" height="100">${kept}</svg>`;
const square = '<path d="M10 10 H90 V90 H10 Z" fill="#ff0000"/>';

const ok = (input) => {
	const r = sanitizeSvg(input);
	expect(r.ok, r.reason).toBe(true);
	wellFormedOutput(r.text);
	return r;
};
const refused = (input) => {
	const r = sanitizeSvg(input);
	expect(r.ok).toBe(false);
	expect(typeof r.reason).toBe('string');
	expect(r.text).toBeUndefined();
	return r.reason;
};

const ELEMENT_NAMES = new Set(SVG_ALLOWED.elements);
const ATTRIBUTE_NAMES = new Set(['xmlns', 'xmlns:xlink', 'id', 'transform', 'xlink:href', ...SVG_ALLOWED.presentation, ...Object.values(SVG_ALLOWED.own).flat()]);
ATTRIBUTE_NAMES.delete('href'); // only ever written as xlink:href
const ID = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

/**
 * An independent reader of the sanitiser's OUTPUT: every `<` opens a tag of a known element, every
 * attribute has a known name and a double-quoted value with nothing unescaped in it, a reference
 * is `#id` or `url(#id)`, and no value outside our own record names a scheme.
 */
function wellFormedOutput(text) {
	expect(text.startsWith(HEAD + ' ') || text.startsWith(HEAD + '>')).toBe(true);
	const open = [];
	const tag = /<(\/?)([^\s<>/]*)((?:\s[^<>]*?)?)(\/?)>/y;
	const attr = /\s([^\s=<>"]+)="([^"<>]*)"/y;
	let i = 0;
	while (i < text.length) {
		const lt = text.indexOf('<', i);
		const between = text.slice(i, lt < 0 ? text.length : lt);
		expect(between).not.toMatch(/[>"]/); // text is escaped
		expect(between.replace(/&(?:amp|lt|gt|quot);/g, '')).not.toContain('&');
		if (lt < 0) break;
		tag.lastIndex = lt;
		const m = tag.exec(text);
		expect(m, 'a "<" that is not a tag at ' + lt + ': ' + text.slice(lt, lt + 40)).not.toBeNull();
		const [, closing, name, attrs, selfClosing] = m;
		expect(ELEMENT_NAMES.has(name), 'element ' + name).toBe(true);
		if (closing) {
			expect(attrs).toBe('');
			expect(open.pop()).toBe(name);
		} else {
			let j = 0;
			while (j < attrs.length) {
				attr.lastIndex = j;
				const a = attr.exec(attrs);
				expect(a, 'attributes of <' + name + '>: ' + attrs.slice(j, j + 60)).not.toBeNull();
				const [, key, value] = a;
				expect(ATTRIBUTE_NAMES.has(key), 'attribute ' + key).toBe(true);
				expect(key.startsWith('on')).toBe(false);
				expect(value.replace(/&(?:amp|lt|gt|quot);/g, '')).not.toContain('&');
				if (key === 'xlink:href') expect(value.slice(1)).toMatch(ID), expect(value[0]).toBe('#');
				if (key !== 'data-tp' && !key.startsWith('xmlns')) {
					expect(value, key).not.toContain(':'); // no scheme: javascript:, data:, http:, ...
					for (const u of value.match(/url\([^)]*\)?/g) ?? []) expect(u.slice(5, -1), key + '=' + value).toMatch(ID), expect(u.slice(0, 5)).toBe('url(#');
					expect(value.replace(/url\(#[^)]*\)/g, '')).not.toMatch(/url\(|expression|@|\\/i);
				}
				j = attr.lastIndex;
			}
			if (!selfClosing) open.push(name);
		}
		i = tag.lastIndex;
	}
	expect(open).toEqual([]);
	// nothing but elements and escaped text: no comment, CDATA, DOCTYPE, processing instruction
	expect(text).not.toMatch(/<[!?]/);
	// the fixed point: the output is its own sanitised form, byte for byte
	const again = sanitizeSvg(text);
	expect(again.ok).toBe(true);
	expect(again.text).toBe(text);
	expect(again.dropped).toEqual({ elements: [], attributes: [] });
	expect(isSanitisedSvg(svgBytes(text))).toBe(true);
	// the vector reader's own gate (64-vector) finds nothing left to take out
	// (its patterns also fire on words inside a label or our own record, which are data: those are set aside)
	const markup = text.replace(/ data-tp="[^"]*"/g, '').replace(/>[^<]+</g, '><');
	const gate = checkSvgText(markup);
	expect(gate.ok).toBe(true);
	expect(gate.stripped).toEqual([]);
	expect(gate.text).toBe(markup);
}

describe('the allow-list', () => {
	test('is exactly this (a name added here is a change to the sanitiser that wants a review)', () => {
		expect(SVG_ALLOWED.elements).toEqual([
			'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
			'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'symbol', 'use', 'text', 'tspan'
		]);
		expect(SVG_ALLOWED.wrappers).toEqual(['switch', 'a']);
		expect(SVG_ALLOWED.presentation).toEqual([
			'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
			'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'stop-color', 'stop-opacity',
			'clip-path', 'clip-rule', 'mask', 'display', 'visibility', 'paint-order', 'vector-effect',
			'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor'
		]);
		expect(SVG_ALLOWED.own).toEqual({
			svg: ['data-tp-vector', 'viewBox', 'width', 'height', 'preserveAspectRatio'],
			g: [], defs: [], title: [], desc: [],
			path: ['d', 'data-tp'],
			rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
			circle: ['cx', 'cy', 'r'],
			ellipse: ['cx', 'cy', 'rx', 'ry'],
			line: ['x1', 'y1', 'x2', 'y2'],
			polyline: ['points'],
			polygon: ['points'],
			linearGradient: ['x1', 'y1', 'x2', 'y2', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'href'],
			radialGradient: ['cx', 'cy', 'r', 'fx', 'fy', 'fr', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'href'],
			stop: ['offset'],
			clipPath: ['clipPathUnits'],
			mask: ['x', 'y', 'width', 'height', 'maskUnits', 'maskContentUnits'],
			symbol: ['viewBox', 'preserveAspectRatio'],
			use: ['href', 'x', 'y', 'width', 'height'],
			text: ['x', 'y', 'dx', 'dy'],
			tspan: ['x', 'y', 'dx', 'dy']
		});
	});

	test('names nothing that runs, embeds, fetches, animates or styles', () => {
		const names = [...SVG_ALLOWED.elements, ...SVG_ALLOWED.wrappers, ...SVG_ALLOWED.presentation, ...Object.values(SVG_ALLOWED.own).flat()];
		for (const banned of ['script', 'foreignObject', 'image', 'iframe', 'object', 'embed', 'audio', 'video', 'style', 'animate', 'set', 'animateMotion', 'animateTransform', 'filter', 'pattern', 'marker', 'feImage', 'handler', 'listener', 'class', 'src', 'xlink:href'])
			expect(names).not.toContain(banned);
		expect(names.filter((n) => /^on/i.test(n))).toEqual([]);
		// the only reference attribute is href, and only on these three
		expect(Object.entries(SVG_ALLOWED.own).filter(([, own]) => own.includes('href')).map(([name]) => name)).toEqual(['linearGradient', 'radialGradient', 'use']);
	});
});

describe('what comes out', () => {
	test('a plain drawing: the same picture, in the canonical form', () => {
		const r = ok(svg(square));
		expect(r.text).toBe(out('<path d="M10 10 H90 V90 H10 Z" fill="#ff0000"/>'));
		expect(r.dropped).toEqual({ elements: [], attributes: [] });
		expect(r.elements).toBe(2);
		expect([r.width, r.height]).toEqual([100, 100]);
	});

	test('every allowed element and a value of every type survive', () => {
		const body =
			'<title>A &amp; B</title><desc>d</desc>' +
			'<defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox" gradientTransform="rotate(45)" spreadMethod="pad"><stop offset="0%" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="rgb(0, 0, 0)"/></linearGradient>' +
			'<linearGradient id="l2" href="#lg"/><radialGradient id="rg" cx="50%" cy="50%" r="50%" fx="0.5" fy="0.5" fr="0" gradientUnits="userSpaceOnUse" gradientTransform="scale(2)" spreadMethod="reflect" xlink:href="#lg"/>' +
			'<clipPath id="cp" clipPathUnits="userSpaceOnUse"><rect x="0" y="0" width="50" height="50" rx="2" ry="2"/></clipPath>' +
			'<mask id="mk" x="0" y="0" width="1" height="1" maskUnits="objectBoundingBox" maskContentUnits="userSpaceOnUse"><circle cx="5" cy="5" r="5" fill="white"/></mask>' +
			'<symbol id="sy" viewBox="0 0 10 10" preserveAspectRatio="xMidYMid meet"><ellipse cx="5" cy="5" rx="4" ry="2"/></symbol></defs>' +
			'<g id="layer" transform="translate(1,2) scale(2)" opacity="0.5" clip-path="url(#cp)" mask="url(#mk)">' +
			'<line x1="0" y1="0" x2="9" y2="9" stroke="currentColor" stroke-width="2px" stroke-linecap="round" stroke-linejoin="bevel" stroke-miterlimit="4" stroke-dasharray="4 2" stroke-dashoffset="1" stroke-opacity="1"/>' +
			'<path d="M0 0 C1 1 2 2 3 3 z"/><polyline points="0,0 5,5 9,0" fill="none"/><polygon points="1 1 2 2 3 1" fill="url(#lg) red" fill-rule="evenodd" fill-opacity="50%" clip-rule="nonzero"/>' +
			'<use xlink:href="#sy" x="1" y="1" width="10" height="10"/>' +
			'<text x="1 2" y="3" dx="1em" dy="-1" font-family="Helvetica, \'Open Sans\'" font-size="12px" font-weight="700" font-style="italic" text-anchor="middle" color="red" visibility="visible" display="inline" paint-order="stroke fill" vector-effect="non-scaling-stroke">Hi <tspan x="4" y="5" dx="0" dy="0">there</tspan></text></g>';
		const r = ok(svg(body, ' preserveAspectRatio="xMidYMid slice"'));
		expect(r.dropped).toEqual({ elements: [], attributes: [] });
		for (const name of SVG_ALLOWED.elements) expect(r.text).toContain('<' + name);
		for (const name of SVG_ALLOWED.presentation) expect(r.text).toContain(' ' + name + '="');
		for (const [name, own] of Object.entries(SVG_ALLOWED.own))
			for (const key of own) if (!key.startsWith('data-tp')) expect(r.text, name + ' ' + key).toMatch(new RegExp('<' + name + '\\b[^>]* ' + (key === 'href' ? 'xlink:href' : key) + '="'));
		expect(r.text).toContain('<title>A &amp; B</title>');
		expect(r.text).toContain('fill="url(#lg) red"');
		expect(r.text).toContain('>Hi <tspan');
	});

	test('`switch` and `a` are written as a plain <g>: what they hold is kept, what they say is not', () => {
		const r = ok(svg(`<switch requiredFeatures="x"><foreignObject width="1" height="1"><p xmlns="http://www.w3.org/1999/xhtml">hi</p></foreignObject><g>${square}</g></switch><a href="https://evil.example/" xlink:href="javascript:alert(1)" target="_blank" transform="scale(2)">${square}</a>`));
		expect(r.text).toBe(out(`<g><g>${square}</g></g><g transform="scale(2)">${square}</g>`));
		expect(r.dropped.elements).toEqual(['foreignObject']);
		expect(r.dropped.attributes).toEqual(['requiredFeatures', 'href', 'target']);
	});

	test('the root always states a size and a viewBox', () => {
		const size = (attrs) => {
			const r = ok(`<svg xmlns="http://www.w3.org/2000/svg"${attrs}>${square}</svg>`);
			return [r.width, r.height, /viewBox="([^"]*)"/.exec(r.text)[1]];
		};
		expect(size('')).toEqual([300, 150, '0 0 300 150']);
		expect(size(' width="40" height="20px"')).toEqual([40, 20, '0 0 40 20']);
		expect(size(' viewBox="0,0,200,50"')).toEqual([200, 50, '0 0 200 50']);
		expect(size(' viewBox="0 0 200 50" width="100"')).toEqual([100, 25, '0 0 200 50']);
		expect(size(' viewBox="0 0 200 50" height="100"')).toEqual([400, 100, '0 0 200 50']);
		expect(size(' viewBox="0 0 200 50" width="100%" height="100%"')).toEqual([200, 50, '0 0 200 50']);
		expect(size(' width="1in" height="25.4mm"')).toEqual([96, 96, '0 0 96 96']);
		expect(size(' width="1e9" height="-5"')).toEqual([16384, 150, '0 0 16384 150']);
		// a viewBox that is not four numbers with a positive size is not one
		expect(size(' viewBox="0 0 0 50"')).toEqual([300, 150, '0 0 300 150']);
		expect(size(' viewBox="0 0 10 10 10"')).toEqual([300, 150, '0 0 300 150']);
	});

	test('text and values are written escaped, whatever they hold', () => {
		const r = ok(svg('<text font-family="a&quot;b">1 &lt; 2 &amp;&amp; <![CDATA[<script>x</script> ]]> &#x3c;b&#62; ]]&gt; &quot;q&quot; &#0;&#xD800;&#x1F600;</text>'));
		expect(r.text).toBe(out('<text font-family="a&quot;b">1 &lt; 2 &amp;&amp; &lt;script&gt;x&lt;/script&gt;  &lt;b&gt; ]]&gt; &quot;q&quot; \u{1F600}</text>'));
		// control characters XML does not allow never reach the output
		expect(ok(svg('<title>a\u0000b\u0008c\u000bd\uFFFEe</title>')).text).toBe(out('<title>abcde</title>'));
	});

	test('text is kept only where text is drawn or described', () => {
		expect(ok(svg(`loose <g>in a group ${square} tail</g><defs>x</defs><rect width="1" height="1">y</rect>`)).text).toBe(out(`<g>${square}</g><defs/><rect width="1" height="1"/>`));
	});

	test('nothing after the root element is read', () => {
		expect(ok(svg(square) + '<script>alert(1)</script><svg><script/></svg> trailing <').text).toBe(out(square));
	});

	test('a file our own exporter wrote keeps its marker and its records', async () => {
		const { writeSvg, readOwnSvg } = await import('../../src/lib/vector/vectorSvg.js');
		const params = { kind: 'path', name: 'a "quoted" <name> & more', paths: [{ closed: true, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }], fillType: 'linear', strokeWidth: 0.02 };
		const written = writeSvg([{ params, matrix: [1, 0, 0, 1, 0.5, 0.25], name: 'Shape one' }, { params: { ...params, fillType: 'solid', fill: '#00ff00' }, matrix: null }]);
		const before = readOwnSvg(written);
		expect(before).toHaveLength(2);
		const r = ok(written);
		expect(r.dropped).toEqual({ elements: [], attributes: [] });
		expect(readOwnSvg(r.text)).toEqual(before);
		// ...and the record is the one attribute a value with a scheme may sit in: it is data, read by JSON.parse
		const odd = ok(svg(`<path d="M0 0" data-tp="{&quot;u&quot;:&quot;javascript:alert(1)&quot;,&quot;h&quot;:&quot;&lt;script&gt;&quot;}"/>`, ' data-tp-vector="1"'));
		expect(odd.text).toContain('data-tp="{&quot;u&quot;:&quot;javascript:alert(1)&quot;,&quot;h&quot;:&quot;&lt;script&gt;&quot;}"');
		expect(ok(svg(square, ' data-tp-vector="yes"')).text).not.toContain('data-tp-vector');
		expect(ok(svg('<rect data-tp="{}" width="1" height="1"/><g data-tp-vector="1"/>')).text).toBe(out('<rect width="1" height="1"/><g/>'));
	});
});

describe('what never comes out', () => {
	test('no script', () => {
		for (const s of [
			'<script>alert(1)</script>',
			'<script type="text/javascript"><![CDATA[alert(1)]]></script>',
			'<SCRIPT>alert(1)</SCRIPT>',
			'<svg:script>x()</svg:script>',
			'<script href="https://evil.example/x.js"/>',
			'<script xlink:href="data:text/javascript,alert(1)"></script>',
			'<g><defs><script>alert(1)</script></defs></g>',
			'<script><g><path d="M0 0"/></g></script>'
		]) {
			const r = ok(svg(s + square));
			expect(r.text.toLowerCase()).not.toContain('script');
			expect(r.text).not.toContain('alert');
			expect(r.text).toContain(square);
		}
	});

	test('no foreignObject, and nothing inside one is hoisted out of it', () => {
		const r = ok(svg(`<foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://evil.example/"></iframe><svg><path d="M1 1" id="inner"/></svg><rect width="5" height="5" id="smuggled"/></body></foreignObject>${square}`));
		expect(r.text).toBe(out(square));
		expect(r.dropped.elements).toEqual(['foreignObject']);
	});

	test('no element outside the list: embeds, media, animation, filters, styles, metadata, a nested <svg>', () => {
		const names = ['image', 'iframe', 'object', 'embed', 'audio', 'video', 'animate', 'set', 'animateMotion', 'animateTransform', 'filter', 'feImage', 'pattern', 'marker', 'metadata', 'view', 'cursor', 'font', 'handler', 'listener', 'svg', 'html', 'constructor', '__proto__', 'toString'];
		for (const name of names) {
			const r = ok(svg(`<${name} href="https://evil.example/x" xlink:href="https://evil.example/y" onload="alert(1)" attributeName="href" to="javascript:alert(1)" id="x"><path d="M0 0" id="child"/></${name}><${name}/>${square}`));
			expect(r.text, name).toBe(out(square));
			expect(r.dropped.elements).toEqual([name]);
		}
	});

	test('no event attributes', () => {
		for (const a of ['onload="alert(1)"', "onclick='alert(1)'", 'ONLOAD="alert(1)"', 'onLoad="alert(1)"', 'onbegin="alert(1)"', 'onfocusin="x"', 'on="x"', 'xlink:onload="x"', 'onerror="&#97;lert(1)"']) {
			const r = ok(svg(`<g ${a}><path d="M0 0" ${a}/></g>`, ' ' + a));
			expect(r.text).toBe(out('<g><path d="M0 0"/></g>'));
			expect(r.dropped.attributes).toHaveLength(1);
		}
	});

	test('no href that leaves the document; `#id` is the only reference', () => {
		const gone = [
			'https://evil.example/a.svg#x', '//evil.example/a.svg#x', 'a.svg#x', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)',
			'&#106;avascript:alert(1)', '&#x6A;avascript:alert(1)', 'java&#9;script:alert(1)', 'java&#10;script:alert(1)', 'java\tscript:alert(1)', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:text/html,<script>alert(1)</script>'.replace(/</g, '&lt;'),
			'blob:https://x/1', 'file:///etc/passwd', 'vbscript:x', '#', '#a b', '#a"b'.replace('"', '&quot;'), '# a', '#a#b', '##a', '#a:b', '#a/../b', '#\u00E9', '', '#' + 'a'.repeat(65)
		];
		for (const h of gone)
			for (const key of ['href', 'xlink:href']) {
				const r = ok(svg(`<defs><linearGradient id="g1" ${key}="${h}"/></defs><use ${key}="${h}"/>`));
				expect(r.text, key + '=' + h).toBe(out('<defs><linearGradient id="g1"/></defs><use/>'));
			}
		const kept = ok(svg('<defs><path id="p.1-a_B" d="M0 0"/></defs><use href="#p.1-a_B"/><use xlink:href=" #p.1-a_B "/>'));
		expect(kept.text).toBe(out('<defs><path id="p.1-a_B" d="M0 0"/></defs><use xlink:href="#p.1-a_B"/><use xlink:href="#p.1-a_B"/>'));
		// both spellings on one element: the first one counts, and only if it is a reference
		expect(ok(svg('<path id="a" d="M0 0"/><use href="https://evil.example/" xlink:href="#a"/>')).text).toBe(out('<path id="a" d="M0 0"/><use/>'));
		// href belongs to <use> and the gradients: nowhere else is it written
		expect(ok(svg('<path href="#a" d="M0 0"/><g xlink:href="#a"/><rect href="#a"/>')).text).toBe(out('<path d="M0 0"/><g/><rect/>'));
	});

	test('no url() but url(#id): paints, clip-path, mask', () => {
		const gone = ['url(https://evil.example/x.svg#a)', 'url("https://evil.example/x.svg#a")', "url('//evil.example/#a')", 'url(x.svg#a)', 'url(data:image/png;base64,AAAA)', 'url( javascript:alert(1) )', 'url(#a', 'url(#a) url(https://evil.example/)', 'URL(#a)', 'url(#a b)', 'url("#a)', 'url(#a)url(#b)', 'image-set(url(x))', 'expression(alert(1))', '-moz-binding:url(x)', 'var(--x)', 'attr(href)', 'red;fill:url(https://evil.example/)', 'url(\\23 a)', '#12', '#gggggg', 'rgb(1,2,3);', 'ab'];
		for (const v of gone) {
			const q = v.replace(/"/g, '&quot;');
			const r = ok(svg(`<rect width="1" height="1" fill="${q}" stroke="${q}" clip-path="${q}" mask="${q}" stop-color="${q}" color="${q}"/>`));
			const text = r.text.replace(' fill="url(#a)" stroke="url(#a)"', ''); // "url(#a) <not a colour>": the reference stays, the rest goes
			expect(text, v).toBe(out('<rect width="1" height="1"/>'));
		}
		const kept = ok(svg(`<rect fill="url(#a)" stroke='url( "#a" ) none' clip-path="url('#a')" mask=" url(#a) "/><rect fill="none" stroke="currentColor" clip-path="none" color="#abc" stop-color="rgba(1, 2, 3, 0.5)"/><rect fill="hsl(120 50% 50% / 0.5)" stroke="#AABBCCDD"/>`));
		expect(kept.text).toBe(out('<rect fill="url(#a)" stroke="url(#a) none" clip-path="url(#a)" mask="url(#a)"/><rect fill="none" stroke="currentColor" color="#abc" stop-color="rgba(1, 2, 3, 0.5)" clip-path="none"/><rect fill="hsl(120 50% 50% / 0.5)" stroke="#AABBCCDD"/>'));
	});

	test('no CSS: a style attribute and a <style> sheet are resolved into attributes, then left out', () => {
		const r = ok(
			svg(
				`<style type="text/css"><![CDATA[
					@import url("https://evil.example/x.css");
					@font-face { font-family: x; src: url(https://evil.example/f.woff) }
					@media screen { .st0 { fill: #111111 } }
					/* a comment { fill: red } */
					.st0 { fill: #ff0000; stroke: url(https://evil.example/s.svg#a); background: url(https://evil.example/b.png); behavior: url(x.htc) }
					path.st1, #two { stroke: #0000ff; stroke-width: 3 }
					g > path { fill: #222222 } path:hover { fill: #333333 } [onload] { fill: #444444 } .st0::after { content: "x" }
					* { opacity: 0.9 }
					rect { fill: blue !important }
				]]></style>
				<path class="st0 st1" d="M0 0" fill="#00ff00"/>
				<path id="two" class="st0" d="M1 1" style="fill: #abcdef; stroke: url(javascript:alert(1)); stroke-width: expression(alert(1)); -moz-binding: url(x); background-image: url(https://evil.example/t.gif); opacity: 0.5 !important"/>
				<rect width="1" height="1" style="fill:red;;:x;transform:rotate(45deg);stroke:"/>`
			)
		);
		// (`*` matches the root too, as it does in a browser)
		expect(r.text).toBe(
			`${HEAD} viewBox="0 0 100 100" width="100" height="100" opacity="0.9"><path d="M0 0" fill="#ff0000" stroke="#0000ff" stroke-width="3" opacity="0.9"/>` +
				'<path id="two" d="M1 1" fill="#abcdef" stroke="#0000ff" stroke-width="3" opacity="0.5"/><rect width="1" height="1" fill="red" opacity="0.9"/></svg>'
		);
		for (const word of ['style', 'class', 'evil', 'import', 'font-face', 'expression', 'binding', 'behavior', 'background', 'important']) expect(r.text).not.toContain(word);
		// a <style> is not an element that is written, wherever it sits, and what is inside it is never markup
		expect(ok(svg(`<defs><style>.a{fill:red}</style></defs><g><style><script>alert(1)</script><path d="M9 9"/></style></g><path class="a" d="M0 0"/>`)).text).toBe(out('<defs/><g/><path d="M0 0" fill="red"/>'));
	});

	test('no comment, processing instruction, CDATA section or DOCTYPE', () => {
		const r = ok(`<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<?xml-stylesheet href="https://evil.example/x.css" type="text/css"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<!-- a comment <script>alert(1)</script> -->\n${svg(`<!-- --><?php echo 1 ?><!--><script>alert(1)</script>-->${square}<title><![CDATA[<b>]]></title>`)}`);
		expect(r.text).toBe(out(square + '<title>&lt;b&gt;</title>'));
	});

	test('no attribute outside the list, and no value its type refuses', () => {
		const r = ok(
			svg(
				'<path d="M0 0 L1 1; alert(1)" transform="rotate(45) javascript:alert(1)" stroke-width="1;x" fill-rule="even odd" id="a b" opacity="expression(1)"/>' +
					'<path d="M0 0" transform="matrix(1 0 0 1 0 0) translate(1,2),scale(2) rotate(1e1) skewX(-1) skewY(.5)" stroke-dasharray="1, 2px 3%" id="ok"/>' +
					'<rect x="1e" y="--1" width="1 2" height="calc(1px)" rx="1px" ry="0x10" constructor="x" __proto__="x" toString="x" hasOwnProperty="x" src="x" formaction="x" xml:base="https://evil.example/" xml:space="preserve" tabindex="0" requiredExtensions="x" data-x="1" aria-label="x" role="img" filter="url(#f)" marker-end="url(#m)" cursor="url(x.cur)" font="12px url(x)" pointer-events="all"/>' +
					'<polyline points="0,0 1,1 L2 2"/><circle cx="1" cy="1" r="1" d="M0 0" points="0 0" viewBox="0 0 1 1"/><stop offset="url(#a)"/><text x="1 2;3" font-family="x; } * { fill: url(https://evil.example/)" font-size="1px;2">t</text>',
				' version="1.1" baseProfile="full" xmlns:evil="https://evil.example/" xmlns:xlink="https://evil.example/" x="0" y="0" xml:lang="en" enable-background="new 0 0 100 100" id="root"'
			)
		);
		expect(r.text).toBe(
			`${HEAD} id="root" viewBox="0 0 100 100" width="100" height="100"><path/>` +
				'<path id="ok" d="M0 0" transform="matrix(1 0 0 1 0 0) translate(1,2),scale(2) rotate(1e1) skewX(-1) skewY(.5)" stroke-dasharray="1 2px 3%"/>' +
				'<rect rx="1px"/><polyline/><circle cx="1" cy="1" r="1"/><stop/><text>t</text></svg>'
		);
		// the two namespaces written are the sanitiser's own constants, whatever the file declared
		expect(r.text).not.toContain('evil');
	});

	test('white space in a value is the plain space; a line break or tab becomes one, anything else refuses the value', () => {
		const r = ok(svg('<path d="M0 0\n\tL1 1" transform="translate(1,\r\n2)" fill="url(\t#a )" stroke-dasharray="1\n2"/><path d="M0\u00A00" transform="scale(2)\u2028" paint-order="stroke\u3000fill" stroke-dasharray="1\u00A02" fill="rgb(1,\u00A02,3)" clip-path="url(\u00A0#a)"/>'));
		expect(r.text).toBe(out('<path d="M0 0  L1 1" transform="translate(1,  2)" fill="url(#a)" stroke-dasharray="1 2"/><path/>'));
		expect(ok(svg('<style>path { stroke-dasharray: 4,\n\t2; fill:\n#ff0000 ! important }</style><path d="M0 0"/>')).text).toBe(out('<path d="M0 0" fill="#ff0000" stroke-dasharray="4 2"/>'));
	});

	test('an element named twice by one id keeps it once; a second attribute of one name does not count', () => {
		expect(ok(svg('<path id="a" d="M0 0"/><rect id="a" width="1" height="1"/><path d="M1 1" d="M2 2" fill="red" fill="blue"/>')).text).toBe(out('<path id="a" d="M0 0"/><rect width="1" height="1"/><path d="M1 1" fill="red"/>'));
	});
});

describe('what is refused whole', () => {
	test('entities: a declaration, an internal subset, a reference to one XML does not define', () => {
		expect(refused(`<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;">]>${svg('<text>&c;</text>')}`)).toMatch(/entities/);
		expect(refused(`<!DOCTYPE svg [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>${svg('<text>&xxe;</text>')}`)).toMatch(/entities/);
		expect(refused(`<!DOCTYPE svg [ <!ELEMENT svg ANY> ]>${svg(square)}`)).toMatch(/entities/);
		expect(refused(`<!doctype svg SYSTEM "x" [<!ENTITY a "b">]>${svg(square)}`)).toMatch(/entities/);
		expect(refused(svg('<text>&xxe;</text>'))).toMatch(/&xxe;/);
		expect(refused(svg('<path d="&d;"/>'))).toMatch(/&d;/);
		expect(refused(`<!ENTITY a "b">${svg(square)}`)).toMatch(/declaration/);
		// a quoted "[" or ">" inside the DOCTYPE's identifiers is not a subset and not its end
		expect(ok(`<!DOCTYPE svg PUBLIC "a[b>c" 'd>[e'>${svg(square)}`).text).toBe(out(square));
	});

	test('text that is not well-formed', () => {
		for (const bad of [
			svg('<path d=M0 fill="red"/>'),
			svg('<path d="M0 0" fill/>'),
			svg('<path d="M0 0"'),
			svg('<g><path d="M0 0"/>'),
			svg('<g></path>'),
			svg('</g>'),
			svg('<path d="M0 0" / >'),
			svg('< path d="M0 0"/>'),
			svg('<path d="M0 0"fill="red"/>').replace('"fill', '"\u00A0fill'),
			svg('<1a/>'),
			svg('a < b'),
			svg('<!-- never closed'),
			svg('<![CDATA[ never closed'),
			svg('<?pi never closed'),
			'<svg xmlns="http://www.w3.org/2000/svg">',
			'<svg',
			'<!DOCTYPE svg',
			'<![CDATA[<svg/>]]>'
		])
			refused(bad);
	});

	test('a file with no <svg> at the top', () => {
		expect(refused('')).toMatch(/No <svg>/);
		expect(refused('just text')).toMatch(/No <svg>/);
		expect(refused('<html><body><svg/></body></html>')).toMatch(/No <svg>/);
		expect(refused('<svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>')).toMatch(/No <svg>/);
		expect(refused('<SVG/>')).toMatch(/No <svg>/);
		expect(refused('<g/><svg/>')).toMatch(/No <svg>/);
		for (const notText of [null, undefined, 5, {}, []]) expect(refused(notText)).toMatch(/not text/);
		expect(ok('<svg/>').text).toBe(`${HEAD} viewBox="0 0 300 150" width="300" height="150"/>`);
	});

	test('the caps: bytes, elements read, elements kept, depth', () => {
		expect(refused(svg(`<title>${'x'.repeat(SVG_MAX_BYTES)}</title>`))).toMatch(/MB/);
		expect(refused(new Uint8Array(SVG_MAX_BYTES + 1))).toMatch(/MB/);
		expect(refused(svg('<path d="M0 0"/>'.repeat(SVG_MAX_ELEMENTS)))).toMatch(new RegExp(`more than ${SVG_MAX_ELEMENTS} elements`));
		expect(ok(svg('<path d="M0 0"/>'.repeat(SVG_MAX_ELEMENTS - 1))).elements).toBe(SVG_MAX_ELEMENTS);
		// elements that would be dropped still count as read
		expect(refused(svg('<metadata>' + '<x/>'.repeat(SVG_MAX_PARSED) + '</metadata>'))).toMatch(new RegExp(`more than ${SVG_MAX_PARSED} elements`));
		expect(ok(svg('<metadata>' + '<x/>'.repeat(SVG_MAX_PARSED - 3) + '</metadata>')).text).toBe(`${HEAD} viewBox="0 0 100 100" width="100" height="100"/>`);
		const nest = (n) => svg('<g>'.repeat(n) + '</g>'.repeat(n));
		expect(refused(nest(SVG_MAX_DEPTH))).toMatch(/deep/);
		ok(nest(SVG_MAX_DEPTH - 1));
		// depth counts inside a dropped subtree too
		expect(refused(svg('<metadata>' + '<x>'.repeat(SVG_MAX_DEPTH) + '</x>'.repeat(SVG_MAX_DEPTH) + '</metadata>'))).toMatch(/deep/);
	});

	test('references that multiply: a <use>, mask or clip-path bomb is refused, a cycle is cut', () => {
		// each level draws the one below twice: 2^n elements from n lines
		const bomb = (n, ref) => svg('<defs><path id="l0" d="M0 0"/>' + Array.from({ length: n }, (_, k) => ref(k + 1, k)).join('') + '</defs>' + `<use xlink:href="#l${n}"/>`);
		const byUse = (k, below) => `<g id="l${k}"><use xlink:href="#l${below}"/><use xlink:href="#l${below}"/></g>`;
		const byMask = (k, below) => `<mask id="l${k}"><rect mask="url(#l${below})"/><rect mask="url(#l${below})"/></mask>`;
		const byClip = (k, below) => `<clipPath id="l${k}"><rect clip-path="url(#l${below})"/><rect clip-path="url(#l${below})"/></clipPath>`;
		const mixed = (k, below) => `<g id="l${k}"><use xlink:href="#l${below}"/><rect mask="url(#l${below})" clip-path="url(#l${below})"/></g>`;
		for (const ref of [byUse, byMask, byClip, mixed]) {
			ok(bomb(8, ref));
			expect(refused(bomb(15, ref))).toMatch(new RegExp(`more than ${SVG_MAX_EXPANDED} elements`));
			expect(refused(bomb(SVG_MAX_DEPTH - 4, ref))).toMatch(/more than|deep/);
		}
		// many references to one small thing are fine: the count is what would be drawn
		ok(svg('<defs><symbol id="s"><path d="M0 0"/><path d="M1 1"/></symbol></defs>' + '<use xlink:href="#s"/>'.repeat(2000)));
		expect(refused(svg('<defs><g id="s">' + '<path d="M0 0"/>'.repeat(30) + '</g></defs>' + '<use xlink:href="#s"/>'.repeat(2000)))).toMatch(/more than/);
		// a chain longer than the limit, written so that following it has to go all the way down
		const chain = (n) => svg(Array.from({ length: n }, (_, k) => `<g id="c${k}"><use xlink:href="#c${k + 1}"/></g>`).join('') + `<path id="c${n}" d="M0 0"/>`);
		ok(chain(SVG_MAX_REF_DEPTH));
		expect(refused(chain(SVG_MAX_REF_DEPTH + 1))).toMatch(/chains references/);
		// cycles: the reference that closes one is taken off, the rest of the drawing stays
		expect(ok(svg('<g id="a"><use xlink:href="#a"/></g>')).text).toBe(out('<g id="a"><use/></g>'));
		expect(ok(svg('<g id="a"><use xlink:href="#b"/></g><g id="b"><use xlink:href="#a"/></g>')).text).toBe(out('<g id="a"><use xlink:href="#b"/></g><g id="b"><use/></g>'));
		expect(ok(svg('<use xlink:href="#root"/>', ' id="root"')).text).toBe(`${HEAD} id="root" viewBox="0 0 100 100" width="100" height="100"><use/></svg>`);
		expect(ok(svg('<mask id="m"><rect mask="url(#m)" clip-path="url(#c)"/></mask><clipPath id="c"><rect mask="url(#m)"/></clipPath>')).text).toBe(out('<mask id="m"><rect clip-path="url(#c)"/></mask><clipPath id="c"><rect/></clipPath>'));
		// a reference to nothing is left alone: it draws nothing
		expect(ok(svg('<use xlink:href="#nowhere"/><rect mask="url(#nowhere)" fill="url(#nowhere)"/>')).text).toBe(out('<use xlink:href="#nowhere"/><rect fill="url(#nowhere)" mask="url(#nowhere)"/>'));
	});
});

describe('bytes', () => {
	test('UTF-8 with or without a byte-order mark, and UTF-16 with one', () => {
		const text = svg('<title>caf\u00E9 \u{1F600}</title>' + square);
		const want = out('<title>caf\u00E9 \u{1F600}</title>' + square);
		const utf8 = new TextEncoder().encode(text);
		expect(ok(utf8).text).toBe(want);
		expect(ok(utf8.buffer.slice(utf8.byteOffset, utf8.byteOffset + utf8.byteLength)).text).toBe(want);
		expect(ok(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8])).text).toBe(want);
		const units = [0xfeff, ...[...text].flatMap((c) => (c.length === 2 ? [c.charCodeAt(0), c.charCodeAt(1)] : [c.charCodeAt(0)]))];
		expect(ok(new Uint8Array(units.flatMap((u) => [u & 0xff, u >> 8]))).text).toBe(want);
		expect(ok(new Uint8Array(units.flatMap((u) => [u >> 8, u & 0xff]))).text).toBe(want);
		// bytes that are not text in any of those are not an SVG
		refused(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
	});

	test('isSanitisedSvg: true for the sanitiser\'s own output, false for anything else', () => {
		const raw = svg(square);
		const clean = ok(raw).text;
		expect(isSanitisedSvg(svgBytes(clean))).toBe(true);
		expect(isSanitisedSvg(svgBytes(clean).buffer)).toBe(true);
		expect(isSanitisedSvg(svgBytes(raw))).toBe(false); // the same picture, not the canonical bytes
		expect(isSanitisedSvg(svgBytes(clean + '\n'))).toBe(false);
		expect(isSanitisedSvg(svgBytes(clean.replace('<path', '<path onload="x"')))).toBe(false);
		expect(isSanitisedSvg(svgBytes(clean.replace('</svg>', '<script/></svg>')))).toBe(false);
		expect(isSanitisedSvg(new Uint8Array([0xef, 0xbb, 0xbf, ...svgBytes(clean)]))).toBe(false);
		expect(isSanitisedSvg(svgBytes('not an svg'))).toBe(false);
		expect(isSanitisedSvg(new Uint8Array(0))).toBe(false);
	});
});

describe('fuzz', () => {
	// a small deterministic generator: every run reads the same 3000 files
	const rng = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0), seed / 4294967296);
	const NAMES = [...SVG_ALLOWED.elements, 'switch', 'a', 'script', 'foreignObject', 'image', 'style', 'animate', 'set', 'filter', 'iframe', 'svg:script', 'x:y', 'SCRIPT', 'metadata'];
	const KEYS = [...ATTRIBUTE_NAMES, 'href', 'style', 'class', 'onload', 'onclick', 'src', 'xml:base', 'xmlns', 'xmlns:x', 'filter', 'attributeName', 'to', 'values', 'data-tp', 'data-tp-vector'];
	const VALUES = [
		'#a', '#b', 'url(#a)', 'url(#b) red', 'red', '#ff0000', 'none', '1', '2px', '50%', '0 0 10 10', 'M0 0 L1 1 Z', '0,0 1,1', 'translate(1 2)', 'evenodd', 'a', 'b', 'a b', 'fill:red;stroke:url(#a)',
		'javascript:alert(1)', 'JAVASCRIPT:alert(1)', '&#106;avascript:alert(1)', 'data:text/html,x', 'https://evil.example/', '//evil.example/', 'url(https://evil.example/)', 'url(javascript:alert(1))',
		'fill:url(https://evil.example/);behavior:url(x)', 'expression(alert(1))', 'alert(1)', '&lt;script&gt;alert(1)&lt;/script&gt;', '&quot;&gt;&lt;script&gt;', "'&gt;&lt;script&gt;", '--&gt;', ']]&gt;', '&amp;lt;script&amp;gt;', '{&quot;a&quot;:1}', '\u0000', '\u202E'
	];
	const TEXTS = ['', 'hello', '&lt;script&gt;alert(1)&lt;/script&gt;', '<![CDATA[<script>alert(1)</script>]]>', '<!-- <script>alert(1)</script> -->', '.a{fill:url(https://evil.example/)} @import "x";', ']]&gt;', '&amp;', '<?x y?>'];

	test('3000 generated files: each is refused, or comes out well-formed, allow-listed and a fixed point', () => {
		const next = rng(81);
		const pick = (list) => list[Math.floor(next() * list.length)];
		const element = (depth) => {
			const name = pick(NAMES);
			const attrs = Array.from({ length: Math.floor(next() * 5) }, () => ` ${pick(KEYS)}=${next() < 0.5 ? '"' + pick(VALUES) + '"' : "'" + pick(VALUES).replace(/'/g, '') + "'"}`).join('');
			if (next() < 0.25) return `<${name}${attrs}/>`;
			let body = pick(TEXTS);
			if (depth < 4) for (let k = Math.floor(next() * 4); k > 0; k--) body += element(depth + 1) + pick(TEXTS);
			return `<${name}${attrs}>${body}</${name}>`;
		};
		let accepted = 0;
		let withDrops = 0;
		for (let n = 0; n < 3000; n++) {
			const rootAttrs = Array.from({ length: Math.floor(next() * 4) }, () => ` ${pick(KEYS)}="${pick(VALUES)}"`).join('');
			const text = `<svg${rootAttrs}>${Array.from({ length: 1 + Math.floor(next() * 4) }, () => element(0)).join('')}</svg>`;
			const r = sanitizeSvg(text);
			if (!r.ok) continue;
			accepted++;
			if (r.dropped.elements.length || r.dropped.attributes.length) withDrops++;
			wellFormedOutput(r.text);
			// outside escaped text and our own record, none of the hostile words is left anywhere
			expect(r.text.replace(/ data-tp="[^"]*"/g, '').replace(/>[^<]*</g, '><')).not.toMatch(/script|alert|evil|javascript/i);
		}
		// the generator is not so hostile that nothing gets through, nor so tame that nothing is dropped
		expect(accepted).toBeGreaterThan(1500);
		expect(withDrops).toBeGreaterThan(1000);
	}, 60000);

	test('3000 mutations of a clean file: a flipped, cut or doubled byte never gets anything else out', () => {
		const next = rng(1881);
		const clean = ok(svg(`<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient><clipPath id="c"><rect width="5" height="5"/></clipPath></defs><g transform="scale(2)" clip-path="url(#c)"><path id="p" d="M0 0 L5 5 Z" fill="url(#g) red"/><use xlink:href="#p" x="5"/><text font-family="A, 'B C'">a &amp; b</text></g>`)).text;
		const SPLICES = ['<', '>', '"', "'", '&', '/', '=', ' ', '<script>', '</script>', 'onload="x" ', 'javascript:', 'href="https://evil.example/" ', '<!--', '-->', '<![CDATA[', ']]>', '<?', '&#x3c;', '<foreignObject>', 'url(', ')', ';', '\u0000'];
		let accepted = 0;
		for (let n = 0; n < 3000; n++) {
			let text = clean;
			for (let k = 1 + Math.floor(next() * 3); k > 0; k--) {
				const at = Math.floor(next() * text.length);
				const how = next();
				if (how < 0.4) text = text.slice(0, at) + SPLICES[Math.floor(next() * SPLICES.length)] + text.slice(at);
				else if (how < 0.7) text = text.slice(0, at) + text.slice(at + 1 + Math.floor(next() * 6));
				else text = text.slice(0, at) + text.slice(at, at + 12) + text.slice(at);
			}
			const r = sanitizeSvg(text);
			if (!r.ok) continue;
			accepted++;
			wellFormedOutput(r.text);
		}
		expect(accepted).toBeGreaterThan(300);
	}, 60000);
});

// mac-81-svg-2 (claude:9 on #765): on receive the sanitiser runs on a PEER's bytes, so no input under the
// size cap may make it slow. Each row is a worst case for one loop or pattern, built to the full 2 MB (or to
// the largest style sheet that is read); sanitizeSvg and isSanitisedSvg (the receive check) must each
// scale linearly: time at 2 MB at most 3x the time at 1 MB (best of 3), under 2 s.
describe('worst-case time (2 MB adversarial inputs)', () => {
	const CEIL_MS = 2000;
	const FLOOR_MS = 150;
	let scale = 1;
	/** `head` + `unit` repeated + `tail`, as close to SVG_MAX_BYTES * scale as whole units allow (all ASCII) */
	const full = (head, unit, tail) => head + unit.repeat(Math.floor((SVG_MAX_BYTES * scale - head.length - tail.length) / unit.length)) + tail;
	/** one timing of fn(input), in ms of THIS thread's CPU time (process.threadCpuUsage), not wall time: in a full
	 * run other test files share the cores and a wall clock counts every slice this thread was descheduled, which
	 * lands unevenly on the 1 MB and 2 MB runs; a quadratic path burns 4x the CPU either way, so the check keeps
	 * its teeth. Falls back to the wall clock where threadCpuUsage is missing. */
	const cpu = typeof process.threadCpuUsage === 'function' ? () => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1000; } : () => performance.now();
	const time = (fn, input) => {
		const t0 = cpu();
		fn(input);
		return cpu() - t0;
	};
	/** linear, not host speed: 2 MB may take at most 3x what 1 MB takes (a quadratic path takes 4x), under a
	 * loose 2 s ceiling; below FLOOR_MS (150 ms) at 2 MB the ratio is load noise and only the 2 s ceiling applies (claude:9: a quadratic path at 2 MB takes seconds). A GC pause or a
	 * load spike can land on every 2 MB run of one attempt, so a ratio miss is measured again (3 attempts);
	 * a quadratic path misses it on every attempt */
	const linear = (name, fn, half, whole) => {
		time(fn, half);
		time(fn, whole);
		let a = Infinity;
		let b = Infinity;
		for (let attempt = 1; attempt <= 3; attempt++) {
			// 3 interleaved pairs (best of 3 each), so host load lands on both sizes alike
			a = Infinity;
			b = Infinity;
			for (let k = 0; k < 3; k++) {
				a = Math.min(a, time(fn, half));
				b = Math.min(b, time(fn, whole));
			}
			console.log(`TIMING ${name}: ${a.toFixed(1)} ms at 1 MB, ${b.toFixed(1)} ms at 2 MB (attempt ${attempt})`);
			if (b >= CEIL_MS) break;
			if (b < FLOOR_MS || b <= 3 * a) return;
		}
		if (b >= FLOOR_MS) expect(b).toBeLessThanOrEqual(3 * a);
		expect(b).toBeLessThan(CEIL_MS);
	};

	// the measure keeps its teeth: a synthetic quadratic function (work ~ length squared) must fail `linear`.
	// `linear` lets one good attempt pass, and a shared CI core that changes speed between the two sizes reads the 4x
	// as 2.6x now and then: measured again then. A measure that lost its teeth fails every time.
	test('the linear check fails a quadratic function (the CPU-time measure still sees it)', { retry: 2, timeout: 60000 }, () => {
		let sink = 0;
		const quad = (input) => {
			const n = input.length / 20000;
			for (let i = 0; i < n * n * 12000; i++) sink += Math.sqrt(i);
		};
		expect(() => linear('synthetic quadratic', quad, 'x'.repeat(1_000_000), 'x'.repeat(2_000_000))).toThrow();
		expect(sink).toBeGreaterThan(0);
	});

	const OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">';
	const style = (unit) => full(`${OPEN}<style>`, unit, '</style></svg>');
	/** a style sheet of `unit` repeated to just under SVG_MAX_CSS, after `body` */
	const css = (unit, body = '', after = '') => `${OPEN}${body}<style>${unit.repeat(Math.floor((SVG_MAX_CSS * scale - after.length) / unit.length))}${after}</style></svg>`;
	const cases = () => [
		['CSS: "/*a" with no close (comment strip)', style('/*a')],
		['CSS: "a{}" with no ";" (indexOf ; per turn)', style('a{}')],
		['CSS: ";" with one "{" at the end (indexOf { per turn)', full(`${OPEN}<style>`, ';', '{}</style></svg>')],
		['CSS: one rule with a huge selector list', full(`${OPEN}${'<g/>'.repeat(4900)}<style>`, 'a,', 'a{fill:red}</style></svg>')],
		['CSS: "*" rules x many decls on 4 900 elements', full(`${OPEN}${'<rect/>'.repeat(4900)}<style>`, '*{fill:red;stroke:blue;opacity:.5;stroke-width:2}', '</style></svg>')],
		['CSS: unclosed "{" nest', style('{')],
		// the same shapes at the largest style sheet that is READ (just under SVG_MAX_CSS), so the loops after the cap run
		['CSS at the cap: "/*a" with no close', css('/*a')],
		['CSS at the cap: "a{}" with no ";"', css('a{}')],
		['CSS at the cap: ";" with one "{" at the end', css(';', '', '{}')],
		['CSS at the cap: one rule with a huge selector list, 4 900 elements', css('a,', '<g/>'.repeat(4900), 'a{fill:red}')],
		['CSS at the cap: "*" rules on 4 900 elements', css('*{fill:red;stroke:blue;opacity:.5;stroke-width:2}', '<rect/>'.repeat(4900))],
		['CSS at the cap: ".c" rules on 4 900 elements that do not match', css('.c{fill:red}', '<rect/>'.repeat(4900))],
		['CSS at the cap: ".c.x" rules on 4 900 class="c" elements (candidates that never match)', css('.c.x{fill:red}', '<rect class="c"/>'.repeat(4900))],
		['CSS at the cap: unclosed "{" nest', css('{')],
		['tag: 2 MB of white space inside <svg ...>', full('<svg', ' ', '></svg>')],
		['tag: 2 MB of white space then a name with no "="', full('<svg', ' ', 'a></svg>')],
		['tag: attribute flood on the root', full('<svg', ' a="1"', '></svg>')],
		['tag: attribute flood on a kept <path>', full(`${OPEN}<path`, ' fill="red"', '/></svg>')],
		['tag: an attribute value that never closes', full(`${OPEN}<path d="`, 'M', '/></svg>')],
		['text: "&" flood in a <text>', full(`${OPEN}<text>`, '&amp;&', '</text></svg>')],
		['text: comments cutting a <text> into pieces', full(`${OPEN}<text>`, 'a<!---->', '</text></svg>')],
		['style attribute: "!" and spaces flood', full(`${OPEN}<path style="fill:red`, '! ', '"/></svg>')],
		['style attribute: ";" flood', full(`${OPEN}<path style="`, ';', 'fill:red"/></svg>')],
		['class attribute: space flood', full(`${OPEN}<path class="`, ' a', '"/></svg>')]
	];
	test('output that escaping makes larger than 2 MB is refused (the fixed point holds for every kept file)', () => {
		expect(refused(full(`${OPEN}<text>`, '"', '</text></svg>'))).toMatch(/over 2 MB once cleaned/);
		const r = ok(`${OPEN}<text>${'"'.repeat(300000)}</text></svg>`);
		expect(r.text.length).toBeGreaterThan(1800000);
	});
	test(`more than ${SVG_MAX_CSS / 1024} KB of style sheet is refused with a sentence`, () => {
		expect(refused(`${OPEN}<style>${'a'.repeat(SVG_MAX_CSS)}</style><style>a</style></svg>`)).toMatch(/more than 256 KB of style sheet/);
		ok(`${OPEN}<style>${' '.repeat(SVG_MAX_CSS - 20)}path{fill:red}</style><path d="M0 0"/></svg>`);
	});
	test('a comment that never ends takes the rest of the style sheet with it; one that ends is read past', () => {
		expect(ok(`${OPEN}<style>path{fill:red}/* path{fill:blue}</style><path d="M0 0"/></svg>`).text).toContain('fill="red"');
		expect(ok(`${OPEN}<style>path{fill:red}/* x */path{fill:blue}</style><path d="M0 0"/></svg>`).text).toContain('fill="blue"');
		expect(ok(`${OPEN}<style>path{fill:red}/*/ path{fill:blue} */</style><path d="M0 0"/></svg>`).text).toContain('fill="red"');
	});
	test('the cascade order is kept: weight, then order (one sort for all elements)', () => {
		const t = ok(`${OPEN}<style>#p{fill:#000001} .c{fill:#000002} path{fill:#000003} .c{stroke:#000004} *{stroke:#000005}</style><path id="p" class="c" d="M0 0"/><path class="c" d="M0 0"/><path d="M0 0"/></svg>`).text;
		expect(t).toContain('<path id="p" d="M0 0" fill="#000001" stroke="#000004"/>');
		expect(t).toContain('<path d="M0 0" fill="#000002" stroke="#000004"/>');
		expect(t).toContain('<path d="M0 0" fill="#000003" stroke="#000005"/>');
	});
	test('a selector list cannot make more than MAX_RULES rules (the last selector of 2 000 is not read)', () => {
		const t = ok(`${OPEN}<style>${Array.from({ length: 2000 }, (_, k) => `.c${k}`).join(',')}{fill:red}</style><path class="c999" d="M0 0"/><path class="c1999" d="M1 1"/></svg>`).text;
		expect(t).toContain('<path d="M0 0" fill="red"/>');
		expect(t).toContain('<path d="M1 1"/>');
	});
	test('a style sheet that sets too much on too many elements is refused', () => {
		const decls = 'fill:red;stroke:blue;opacity:.5;stroke-width:2;';
		expect(refused(`${OPEN}${'<rect/>'.repeat(4900)}<style>${`*{${decls}}`.repeat(1000)}</style></svg>`)).toMatch(/sets too much on too many elements/);
	});
	scale = 0.5;
	const HALF = cases();
	scale = 1;
	const CASES = cases();
	const enc = (s) => new TextEncoder().encode(s);
	CASES.forEach(([name, input], k) => {
		test(`${name}: sanitizeSvg and isSanitisedSvg are linear (2 MB <= 3x 1 MB, under ${CEIL_MS} ms)`, () => {
			expect(enc(input).length).toBeLessThanOrEqual(SVG_MAX_BYTES);
			if (!name.startsWith('CSS at the cap')) expect(input.length).toBeGreaterThan(SVG_MAX_BYTES - 64);
			linear(`${name} (sanitizeSvg)`, sanitizeSvg, HALF[k][1], input);
			linear(`${name} (isSanitisedSvg)`, isSanitisedSvg, enc(HALF[k][1]), enc(input));
		}, 60000);
	});
});

// mac-81-svg-2 (c): a kept `data-tp` record is JSON.parsed in readOwnSvg (src/lib/vector/vectorSvg.js), which
// placeSvg calls on checkSvgText's copy of the sanitised text. The sanitiser keeps the record as an opaque
// string (<= 400 000 characters); what makes a hostile one harmless is the reader: JSON.parse inside a
// try (a broken record is skipped), then cleanVector, which BUILDS a new record from literal keys with
// typed, clamped values, then svgItemsVerdict (shapes and points in all).
describe('a hostile data-tp record (the 64-vector reader)', () => {
	const KEYS = ['kind', 'width', 'height', 'radius', 'points', 'innerRatio', 'corner', 'paths', 'fillType', 'fill', 'fill2', 'gradAngle', 'gradX', 'gradY', 'gradR', 'stops', 'stroke', 'strokeWidth', 'join', 'cap', 'dash', 'gap', 'depth', 'bevel', 'bevelSegments'];
	const file = (records) =>
		`<svg xmlns="http://www.w3.org/2000/svg" data-tp-vector="1" viewBox="0 0 100 100">${records.map((r) => `<path d="M0 0 L1 1" data-tp='${r}'/>`).join('')}</svg>`;
	/** the path placeSvg takes: sanitise (import / receive), the 64-vector text gate, the reader, the caps */
	const place = async (records) => {
		const { readOwnSvg } = await import('../../src/lib/vector/vectorSvg.js');
		const { svgItemsVerdict } = await import('../../src/lib/vector/vectorSvgSafety.js');
		const r = ok(file(records));
		const gate = checkSvgText(r.text);
		expect(gate.ok).toBe(true);
		const items = readOwnSvg(gate.text) ?? [];
		return { items, verdict: svgItemsVerdict(items) };
	};
	const typed = (p) => {
		expect(Object.keys(p).filter((k) => k !== 'layer').sort()).toEqual([...KEYS].sort());
		expect(Object.getPrototypeOf(p)).toBe(Object.prototype);
		for (const k of ['width', 'height', 'radius', 'points', 'innerRatio', 'corner', 'gradAngle', 'gradX', 'gradY', 'gradR', 'strokeWidth', 'dash', 'gap', 'depth', 'bevel', 'bevelSegments']) {
			expect(typeof p[k], k).toBe('number');
			expect(Number.isFinite(p[k]), k).toBe(true);
			expect(Math.abs(p[k]), k).toBeLessThanOrEqual(360);
		}
		for (const k of ['kind', 'fillType', 'join', 'cap']) expect(typeof p[k], k).toBe('string');
		for (const k of ['fill', 'fill2', 'stroke']) expect(p[k], k).toMatch(/^#[0-9a-f]{6}$/);
		expect(Array.isArray(p.paths) && Array.isArray(p.stops)).toBe(true);
		for (const sub of p.paths) for (const n of sub.nodes) for (const v of [n.x, n.y, n.ix, n.iy, n.ox, n.oy]) expect(Number.isFinite(v) && Math.abs(v) <= 200).toBe(true);
		for (const [off, colour] of p.stops) expect(off >= 0 && off <= 1 && /^#[0-9a-f]{6}$/.test(colour)).toBe(true);
	};

	test('wrong types come back as the defaults, every value typed', async () => {
		const { items } = await place(['{"kind":["path"],"width":"9","height":{"valueOf":1},"points":true,"fill":{"x":1},"stroke":"red","paths":"M0 0","stops":{"length":100000000},"join":7,"layer":"9"}']);
		expect(items).toHaveLength(1);
		typed(items[0].params);
		expect(items[0].params.kind).toBe('rect');
		expect(items[0].params.width).toBe(1);
		expect(items[0].params.stops).toEqual([]);
	});

	test('huge and non-finite numbers are clamped or dropped', async () => {
		const { items } = await place(['{"kind":"path","width":1e308,"strokeWidth":1e999,"gradAngle":-1e308,"points":1e300,"layer":1e308,"paths":[{"nodes":[{"x":1e308,"y":-1e308,"ix":1e999},{"x":0,"y":0},{"x":"1","y":2}]}],"stops":[[1e308,"#FFFFFF"],[-1e308,"#00ff00"]]}']);
		const p = items[0].params;
		typed(p);
		expect(p.width).toBe(200);
		expect(p.points).toBe(64);
		expect(p.paths[0].nodes).toHaveLength(2);
		expect(p.paths[0].nodes[0]).toMatchObject({ x: 200, y: -200, ix: 0 });
		expect(p.stops).toEqual([[0, '#00ff00'], [1, '#ffffff']]);
	});

	test('__proto__ and constructor keys pollute nothing and are not copied', async () => {
		const { items } = await place(['{"__proto__":{"kind":"path","polluted":1,"paths":[{"nodes":[{"x":1,"y":1},{"x":2,"y":2}]}]},"constructor":{"prototype":{"polluted":1}},"kind":"ellipse"}']);
		const p = items[0].params;
		typed(p);
		expect(p.kind).toBe('ellipse');
		expect(p.paths).toEqual([]);
		expect(Object.hasOwn(p, '__proto__') || Object.hasOwn(p, 'constructor') || 'polluted' in p).toBe(false);
		expect({}.polluted).toBeUndefined();
		expect(Object.prototype.polluted).toBeUndefined();
	});

	test('a 400 KB record is read, cut to MAX_NODES, and a 400 001-character one is never kept', async () => {
		const { MAX_NODES } = await import('../../src/lib/vector/vectorRecord.js');
		const node = '{"x":1,"y":2},';
		const head = '{"kind":"path","paths":[{"nodes":[';
		const tail = '{"x":0,"y":0}]}]}';
		const big = head + node.repeat(Math.floor((400000 - head.length - tail.length) / node.length)) + tail;
		expect(big.length).toBeLessThanOrEqual(400000);
		expect(big.length).toBeGreaterThan(400000 - node.length);
		const took = stopwatch();
		const { items, verdict } = await place([big, big]); // two: escaped, each is about 970 KB of output
		const ms = took();
		console.log(`TIMING data-tp: two 400 KB records through sanitise + gate + reader + caps: ${ms.toFixed(1)} ms`);
		expect(ms).toBeLessThan(1000);
		expect(items).toHaveLength(2);
		for (const it of items) {
			typed(it.params);
			expect(it.params.paths[0].nodes.length).toBe(MAX_NODES);
		}
		expect(verdict).toBeNull(); // 2 x 4 000 points: under MAX_SVG_NODES
		// three are over 2 MB once escaped: refused whole, since that output would not be its own fixed point
		expect(refused(file([big, big, big]))).toMatch(/over 2 MB once cleaned/);
		const over = big + ' '.repeat(400001 - big.length);
		const r = ok(file([over]));
		expect(r.text).not.toContain('data-tp=');
		expect(r.dropped.attributes).toContain('data-tp');
	});

	test('a record that is not JSON is skipped, the rest still read', async () => {
		const { items } = await place(['{"kind":', '{"kind":"star"}', 'null', '[]', '"x"']);
		expect(items.map((it) => it.params.kind)).toEqual(['star', 'rect', 'rect', 'rect']);
		for (const it of items) typed(it.params);
	});
});
