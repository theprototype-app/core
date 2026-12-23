// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { installReliefShader, reliefDefines } from '../../src/lib/relief/reliefShader.js';
import { RELIEF_LEVELS, RELIEF_DEEPEST } from '../../src/lib/relief/reliefGate.js';
import { readFileSync } from 'node:fs';

const stock = { ...THREE.ShaderChunk };
const C = { ...stock };
installReliefShader(C);

/** enough of a preprocessor to answer: what does the compiler see with these names defined? */
function seen(code, defined) {
	const on = new Set(defined);
	const out = [];
	const stack = [];
	const live = () => stack.every((s) => s.live);
	const test = (e) => new Function('return ' + e.replace(/defined\(\s*(\w+)\s*\)/g, (_, n) => String(on.has(n))).replace(/\b[A-Z]\w+\b/g, '0'))();
	for (const line of code.split('\n')) {
		const m = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif|define|undef)\b\s*(.*)$/.exec(line);
		if (!m) {
			if (live() && line.trim()) out.push(line.trim());
			continue;
		}
		const [, d, rest] = m;
		if (d === 'ifdef' || d === 'ifndef' || d === 'if') {
			const v = d === 'if' ? !!test(rest) : on.has(rest.trim()) === (d === 'ifdef');
			stack.push({ live: v, taken: v });
		} else if (d === 'elif' || d === 'else') {
			const s = stack.at(-1);
			s.live = !s.taken && (d === 'else' || !!test(rest));
			s.taken ||= s.live;
		} else if (d === 'endif') stack.pop();
		else if (live()) d === 'define' ? on.add(rest.split(/[\s(]/)[0]) : on.delete(rest.trim());
	}
	expect(stack.length).toBe(0);
	return out.join('\n');
}
const changed = Object.keys(C).filter((k) => C[k] !== stock[k]);

describe('deep relief shader blocks', () => {
	it('finds every place it patches in this version of three', () => {
		expect(changed.sort()).toEqual(
			['alphamap_fragment', 'aomap_fragment', 'bumpmap_pars_fragment', 'clearcoat_normal_fragment_maps', 'clipping_planes_fragment', 'emissivemap_fragment', 'lights_fragment_begin', 'map_fragment', 'metalnessmap_fragment', 'normal_fragment_maps', 'roughnessmap_fragment'].sort()
		);
		for (const k of ['map_fragment', 'roughnessmap_fragment', 'metalnessmap_fragment', 'normal_fragment_maps', 'emissivemap_fragment', 'aomap_fragment', 'alphamap_fragment']) {
			expect(C[k], k).toContain('tpTex( ');
			expect(C[k].replace(/#define tpTex texture2D/g, ''), k).not.toContain('texture2D(');
		}
		// point, spot, sun and directional lights
		expect(C.lights_fragment_begin.match(/tpRelShadow\(/g).length).toBe(stock.lights_fragment_begin.match(/RE_Direct\( directLight,/g).length);
		expect(C.normal_fragment_maps).toContain('tpRelNormal( normal ); else');
	});

	it('leaves a material without relief the stock code', () => {
		for (const names of [[], ['USE_MAP', 'USE_AOMAP', 'USE_BUMPMAP', 'STANDARD'], ['TP_RELIEF', 'USE_MAP']])
			for (const k of changed) expect(seen(C[k], names).replaceAll('tpTex(', 'texture2D('), k + ' ' + names).toBe(seen(stock[k], names.filter((n) => n !== 'TP_RELIEF')));
	});

	it('adds its code with relief and a height map', () => {
		const names = ['TP_RELIEF', 'USE_BUMPMAP', 'TP_RELIEF_ON'];
		expect(seen(C.clipping_planes_fragment, names)).toContain('tpRelief( - vViewPosition );');
		expect(seen(C.aomap_fragment, names)).toContain('tpRelOpen()');
	});

	it('the shader text caps the walk at the depth the app lets anyone set (a read of the source, nothing is drawn)', () => {
		const src = readFileSync('src/lib/relief/reliefShader.js', 'utf8');
		expect(RELIEF_DEEPEST).toBe(0.5);
		expect(src).toContain('#define TP_RELIEF_DEEPEST ${RELIEF_DEEPEST.toFixed(3)}');
		expect(src).toContain('float deep = min( bumpScale, TP_RELIEF_DEEPEST );');
		// after that line the walk reads the capped depth only
		expect(src.split('float deep = min(')[1].split('TP_RELIEF_LITE')[0]).not.toMatch(/bumpScale(?!, TP_RELIEF_DEEPEST)/);
		expect(readFileSync('src/lib/cinematic/reliefCover.js', 'utf8')).toContain('uniform(Math.min(m.bumpScale, RELIEF_DEEPEST)).onObjectUpdate(() => Math.min(m.bumpScale, RELIEF_DEEPEST))');
	});
	it('names the levels by numbers a preprocessor can compare', () => {
		for (const low of [false, true]) {
			const d = reliefDefines({ shadow: true, cut: true }, low);
			for (const k of ['TP_RELIEF_NEAR', 'TP_RELIEF_FAR', 'TP_RELIEF_REFINE', 'TP_RELIEF_SHADOWS', 'TP_RELIEF_LIGHTS', 'TP_RELIEF_FADE']) expect(Number.isInteger(d[k]), k).toBe(true);
			expect(d.USE_UV).toBe('');
		}
		expect(reliefDefines({ shadow: false, cut: false }, false)).not.toHaveProperty('TP_RELIEF_CUT');
		expect(reliefDefines({ shadow: true, cut: false }, true).TP_RELIEF_SHADOWS).toBe(0);
		expect(RELIEF_LEVELS.low.far).toBeLessThan(RELIEF_LEVELS.full.far);
	});

	// Quest 3, the whole view relief: every read of a picture costs a headset about a third of a millisecond
	it('the low level drops the reads a headset pays for', () => {
		const pars = C.bumpmap_pars_fragment;
		const lite = (/** @type {string} */ from, /** @type {string} */ to) => {
			const body = pars.slice(pars.indexOf(from), pars.indexOf(to, pars.indexOf(from)));
			return body.slice(body.indexOf('#ifdef TP_RELIEF_LITE'), body.indexOf('#else'));
		};
		expect(reliefDefines({ shadow: true, cut: false }, true)).toHaveProperty('TP_RELIEF_LITE');
		expect(reliefDefines({ shadow: true, cut: false }, false)).not.toHaveProperty('TP_RELIEF_LITE');
		expect(lite('float tpRelOpen()', '\n}')).toMatch(/return/);
		expect(lite('float tpRelOpen()', '\n}')).not.toMatch(/texture/);
		expect(lite('vec3 tpRelNormal(', '\n}').match(/tpRelAt\(/g)).toHaveLength(3);
	});
});
