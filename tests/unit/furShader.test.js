import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { coatFragment, coatVertex, fringeFragment, shellFragment, shellVertex } from '../../src/lib/fur/furShader.js';
import { FUR_LEVELS } from '../../src/lib/fur/furCore.js';

/** The fur shaders are three's own and long hair's, with pieces put in by their text. Text that is no longer there puts nothing in, and says nothing. */
/** a coat of few hairs has no dark roots */
const OPEN = ['uniform float fuDeep;', 'mix(0.3, 1.0, fuDeep)', 'mix(0.92, 1.3, along), fuDeep)', 'hrOpen = mix(1.0, hrOpen, fuDeep);'];

describe('every piece of the fur shaders lands', () => {
	const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
	it('the coat', () => {
		expect(coatVertex(vertexShader, true)).toContain('only other things throw a shadow');
		expect(coatVertex(vertexShader, true)).toContain('normalize(hsN) * fuTime.w');
		const s = coatFragment(fragmentShader);
		for (const piece of ['fuTip.rgb', 'a mane is coarse', ...OPEN]) expect(s).toContain(piece);
	});
	it('a hair that stands for many differs less: its luck is the faded one', () => {
		const s = coatVertex(vertexShader, true);
		for (const piece of ['vHsR = fuKind;', 'float share = mix(sqrt(keep), 1.0, grass);', 'hsK.x = mix(0.57, t, held);', 'fuSpread * mix(0.2, 1.0']) expect(s).toContain(piece);
		expect(s).not.toContain('vHsR = aRand;');
	});
	it('the least level alone has thin, darker ends: without the define every other level compiles what it did', () => {
		const v = coatVertex(vertexShader, true), f = coatFragment(fragmentShader);
		expect(v).toContain('#ifdef FUR_THIN');
		for (const piece of ['#define FU_TIP (0.55 * fuTip.a)', 'FU_TIP * smoothstep', 'fuOwn = diffuseColor.rgb;', 'fuBorn = 1.0 -', 'hrOpen = mix(hrOpen, fuSkin.w, fuBorn);', 'wrap = mix(wrap, 0.5 * fuSkin.x * (1.0 - 0.6 * hrWet), fuBorn);', 'hrGloss = mix(', 'gl_FragColor.a *= fuMark;']) expect(f).toContain(piece);
		/** the text a level without FUR_THIN compiles @param {string} s */
		const others = (s) => s.replace(/#if(?:def FUR_THIN|[^\n]*defined\( FUR_THIN \)[^\n]*)\n(?:(?!#endif|#else)[^\n]*\n)*(?:#else\n((?:(?!#endif)[^\n]*\n)*))?#endif\n?/g, '$1');
		expect(others(v)).not.toMatch(/FUR_THIN|taper = t < 0\.18/);
		expect(others(f)).not.toMatch(/FUR_THIN|fuBorn|fuOwn|fuMark|fuSkin|0\.55 \* fuTip/);
		expect(others(f)).toContain('#define FU_TIP fuTip.a');
		expect(Object.entries(FUR_LEVELS).filter(([, l]) => l.thin).map(([n]) => n)).toEqual(['simple']);
		expect(FUR_LEVELS.simple.strands).toBe(10000);
	});
	it('no variable has the name of a function: grass has functions of its own, and there it would not compile', () => {
		const s = coatVertex(vertexShader, true);
		const names = (/** @type {RegExp} */ re) => [...s.matchAll(re)].map((m) => m[1]);
		const functions = names(/^(?:float|vec[234]|mat[34]|void|bool|int) (\w+)\(/gm), variables = names(/^(?:uniform |attribute |varying |const )?(?:highp )?(?:float|vec[234]|mat[34]|bool|int) (\w+)\s*[;=]/gm);
		expect(functions).toContain('fuLuck');
		expect(variables).toContain('fuKind');
		expect(variables.filter((n) => functions.includes(n))).toEqual([]);
	});
	it('a face that moves takes its hairs and its undercoat along', () => {
		expect(coatVertex(vertexShader, true)).toContain('stand += fuMove(int(aCorner + 0.5));');
		expect(shellVertex(vertexShader)).toContain('stand += fuMove(gl_VertexID);');
	});
	it('the soft edge', () => {
		for (const piece of ['varying vec2 vFuSoft', 'diffuseColor.a *= vFuSoft.x']) expect(fringeFragment(fragmentShader)).toContain(piece);
	});
	it('the undercoat, matt, with numbers of its own', () => {
		expect(shellVertex(vertexShader)).toContain('vFuAt = vec4(position');
		const s = shellFragment(fragmentShader);
		for (const piece of ['the undercoat is matt', 'float along = fuK.x;', 'float fuDot(', 'if (fuCover <= 0.5 && h > fuHigh.x + 0.5 * fuHigh.y) discard', ...OPEN]) expect(s).toContain(piece);
		expect(s).not.toMatch(/varying vec4 fuR|vHsR/);
	});

	it('a step away the undercoat still shows hairs: coarser cells, longer and narrower hairs, the light of the average', () => {
		const s = shellFragment(fragmentShader);
		for (const piece of ['press = mix(0.72, 0.88, slim)', 'log2(0.4 / size)', 'mix(1.0, 0.6, slim)', 'smoothstep(0.45, 1.0, size)', 'diffuseColor.rgb *= fuEven;']) expect(s).toContain(piece);
		expect(s).not.toContain('HAIRY');
		// one and the same number going in and coming out, or the coat gets lighter or darker as one walks away
		const [, a] = /fuEven = mix\(([\d.]+), 1\.0, smoothstep\(0\.3, 0\.8, size\)\)/.exec(s) ?? [], [, b] = /fuEven \/= mix\(([\d.]+), 1\.0, far\)/.exec(s) ?? [];
		expect(a).toBeTruthy();
		expect(a).toBe(b);
	});
});
