// @ts-nocheck -- a build-time helper over the bundler's syntax tree; svelte-check has no node types here
// boot-diet: COMMENTS INSIDE SHADER TEXT DO NOT SHIP. A minifier drops JavaScript comments but never looks inside a
// template literal, so every `// why` in a shader went to every player before the first frame (8 KB gz of the Play
// boot, the water surface alone 5.4 KB raw). This takes them out of the shader literals at build time. Only comments
// go: every line of code keeps its text and its indentation, so the `.replace('#include <...>', ...)` patches still match.
//
// What is left alone:
//   - a literal that is not a shader (isShader: it needs a GLSL marker and must hold no JavaScript);
//   - a comment that touches a `${...}` or an escape sequence (what ends it is not known here);
//   - a marker comment (`//!BEGIN_POST_CHUNK`: troika finds its own chunks by it);
//   - TEXT A PERSON READS OR EDITS (the starter shaders the code editor opens, src/lib/shaderCode.js). In src/ only a
//     literal tagged `/* glsl */` is stripped: the tag says "text for the graphics card". Leave it off anything shown.
// tests/unit/glslComments.test.js holds the rules and that no shader in the app loses a line of code.

const PACKAGES = /\/node_modules\/(?:three|three-mesh-bvh|postprocessing|troika-[\w-]+|@threlte\/[\w-]+)\//;
const TAGGED = /\/\*\s*glsl\s*\*\/\s*$/;
const HOLE = '\u0000';
const COMMENT = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const GLSL = /#include <|\bgl_(?:Position|FragColor|FragCoord|PointSize)\b|\bvoid\s+main\w*\s*\(|\b(?:uniform|varying|attribute|in|out|const|highp|mediump)?\s*\b(?:vec[234]|mat[34]|sampler2D|float)\s+\w+\s*[=;(,)[]/;
const SCRIPT = /=>|\b(?:function|var|let|document|window|return typeof|import|export)\b|https?:/;

/** @param {string} text shader text, `${}` as HOLE @returns {boolean} */
function isShader(text) {
	const code = text.replace(COMMENT, ' ');
	return GLSL.test(code) && !SCRIPT.test(code);
}

/** The same shader without its comments: a line that was only a comment goes whole. @param {string} text */
function stripComments(text) {
	const removable = (c) => !c.includes(HOLE) && !/^(?:\/\/|\/\*)!/.test(c) && !/\\(?!`)/.test(c);
	return text.replace(/(^|\n)([ \t]*)(\/\*[\s\S]*?\*\/|\/\/[^\n]*)[ \t]*(?=\n)|[ \t]*(\/\*[\s\S]*?\*\/|\/\/[^\n]*)/g, (all, nl, _indent, line, tail) => {
		if (line !== undefined) return !removable(line) ? all : nl === '\n' ? '' : nl;
		if (!removable(tail)) return all;
		return tail.startsWith('//') ? '' : ' ';
	});
}

/** @param {any} node @param {(n: any) => void} visit */
function walk(node, visit) {
	if (!node || typeof node !== 'object') return;
	if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
	if (typeof node.type === 'string') visit(node);
	for (const key in node) if (key !== 'loc' && typeof node[key] === 'object') walk(node[key], visit);
}

/**
 * The module with its shader comments removed, or null when there is nothing to remove.
 * @param {string} code @param {string} id @param {(code: string) => any} parse
 * @returns {{code: string, removed: number} | null}
 */
function stripShaderComments(code, id, parse) {
	const file = id.split('?')[0].replace(/\\/g, '/');
	if (/\?/.test(id) || !/\.(?:js|mjs|ts)$/.test(file)) return null;
	const pkg = PACKAGES.test(file);
	if (!pkg && file.includes('/node_modules/')) return null;
	if (!code.includes('`') || !/\/\/|\/\*/.test(code) || !GLSL.test(code)) return null;
	const cuts = [];
	walk(parse(code), (node) => {
		if (node.type !== 'TemplateLiteral' || !(pkg || TAGGED.test(code.slice(Math.max(0, node.start - 40), node.start)))) return;
		const parts = node.quasis.map((q) => code.slice(q.start, q.end));
		// the parser may count the delimiters into a quasi: take the text between them
		const raw = node.quasis.map((q, i) => parts[i].replace(/^[`}]/, '').replace(/(`|\$\{)$/, ''));
		const text = raw.join(HOLE);
		if (!isShader(text)) return;
		const next = stripComments(text).split(HOLE);
		if (next.length !== raw.length) return;
		raw.forEach((r, i) => {
			if (next[i] === r) return;
			const start = node.quasis[i].start + parts[i].indexOf(r);
			cuts.push([start, start + r.length, next[i]]);
		});
	});
	if (!cuts.length) return null;
	cuts.sort((a, b) => b[0] - a[0]);
	let out = code;
	for (const [start, end, text] of cuts) out = out.slice(0, start) + text + out.slice(end);
	return { code: out, removed: code.length - out.length };
}

/** the plugin (vite.config.ts): the client build only, before anything rewrites the source */
function glslCommentsPlugin() {
	return {
		name: 'tp:glsl-comments',
		apply: 'build',
		enforce: 'pre',
		transform(code, id, opts) {
			if (opts?.ssr) return null;
			const res = stripShaderComments(code, id, (text) => this.parse(text, { lang: /\.ts$/.test(id) ? 'ts' : 'js' }));
			return res && { code: res.code, map: null };
		}
	};
}

module.exports = { stripShaderComments, stripComments, isShader, glslCommentsPlugin };
