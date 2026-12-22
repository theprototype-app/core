// @ts-nocheck -- fixture test over the app's own sources
// boot-diet: comments inside shader text do not ship, and nothing else in a shader changes.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseAst } from 'rolldown/parseAst';

const { stripShaderComments, stripComments } = createRequire(import.meta.url)('../../scripts/glsl-comments.cjs');
const root = new URL('../../', import.meta.url).pathname;
const strip = (code, id = '/app/src/lib/x.js') => stripShaderComments(code, id, (text) => parseAst(text))?.code ?? null;

/** what the graphics compiler reads: no comments, one space for any run of white space, no empty line */
const tokens = (text) => {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		if (text.startsWith('//', i)) while (i < text.length && text[i] !== '\n') i++;
		else if (text.startsWith('/*', i)) {
			i = text.indexOf('*/', i) + 1;
			out += ' ';
			continue;
		}
		out += text[i] ?? '';
	}
	return out.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
};

describe('shader comments', () => {
	it('go: whole lines, line ends and blocks; the code keeps its text and indentation', () => {
		const src = '\n\t// why\n\tfloat a = 1.0; // one\n\t/* two\n\tlines */\n\tfloat/* x */b;\n';
		expect(stripComments(src)).toBe('\n\tfloat a = 1.0;\n\tfloat b;\n');
	});

	it('stay where their end is not certain, and as markers', () => {
		const hole = 'void main() {\n// ${n} lights\n#define N 1 // \\n\n//!BEGIN_POST_CHUNK\n}';
		expect(strip('const s = /* glsl */ `' + hole + '`;')).toBeNull();
	});

	it('a hole in the code does not stop the comments beside it', () => {
		const out = strip('const s = /* glsl */ `uniform float u; // gone\nfloat x = ${v}; // gone too\nvoid main() {}`;');
		expect(out).toBe('const s = /* glsl */ `uniform float u;\nfloat x = ${v};\nvoid main() {}`;');
	});

	it('only a tagged shader in the app, and no script text', () => {
		expect(strip('const s = `void main() {} // shown`;')).toBeNull();
		expect(strip('const s = /* glsl */ `void main() {} // x`;', '/app/src/lib/x.js?raw')).toBeNull();
		expect(strip('const s = /* glsl */ `const f = () => vec3(1.0); // js`;')).toBeNull();
		expect(strip('const s = `void main() {} // x`;', '/app/node_modules/other/a.js')).toBeNull();
	});

	it('the starter shaders people open keep theirs', () => {
		expect(strip(readFileSync(root + 'src/lib/shaderCode.js', 'utf8'), root + 'src/lib/shaderCode.js')).toBeNull();
	});

	it('no shader in the app or three loses a line of code', () => {
		const files = [
			...readdirSync(root + 'src/lib', { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => 'src/lib/' + f),
			...['objects/Sky.js', 'lines/LineMaterial.js'].map((f) => 'node_modules/three/examples/jsm/' + f),
			'node_modules/three/build/three.module.js'
		];
		let changed = 0;
		for (const file of files) {
			const code = readFileSync(root + file, 'utf8');
			const out = strip(code, root + file);
			if (out === null) continue;
			changed++;
			const literals = (text) => {
				const found = [];
				JSON.stringify(parseAst(text), (_k, v) => (v?.type === 'TemplateElement' && found.push(v.value.raw), v));
				return found;
			};
			const [before, after] = [literals(code), literals(out)];
			expect(after.length, file).toBe(before.length);
			after.forEach((text, i) => text !== before[i] && expect(tokens(text), file).toBe(tokens(before[i])));
		}
		expect(changed).toBeGreaterThanOrEqual(9);
	});
});
