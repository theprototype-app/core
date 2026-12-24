import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { coatFragment, coatVertex, fringeFragment, shellFragment, shellVertex } from '../../src/lib/fur/furShader.js';

/** The fur shaders are three's own and long hair's, with pieces put in by their text. Text that is no longer there puts nothing in, and says nothing. */
describe('every piece of the fur shaders lands', () => {
	const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
	it('the coat', () => {
		expect(coatVertex(vertexShader, true)).toContain('only other things throw a shadow');
		const s = coatFragment(fragmentShader);
		for (const piece of ['fuTip.rgb', 'a mane is coarse']) expect(s).toContain(piece);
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
		for (const piece of ['the undercoat is matt', 'float along = fuK.x;', 'float fuDot(', 'if (fuCover <= 0.5) discard']) expect(s).toContain(piece);
		expect(s).not.toMatch(/varying vec4 fuR|vHsR/);
	});
});
