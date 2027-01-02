// @ts-nocheck -- a build-time helper; svelte-check has no node types here
// boot-diet: SMAA'S LOOKUP PICTURE LOADS WITH THE FIRST SMAA EFFECT. `postprocessing` keeps the area texture of its
// anti-aliasing effect as a 67 KB base64 literal in its one module file, so every page that draws through the composer
// paid 52 KB gz for it before the first frame, with or without the effect. The effect already waits for the picture
// (an <img> and its load event: until then it draws the frame without smoothing), so the literal moves into a module
// of its own and the two places that set `areaImage.src` import it. One chunk file; dev serves the package as it is.
// A postprocessing upgrade that moves an anchor stops the build (and tests/unit/smaaArea.test.js), so the picture
// cannot come back to the boot unseen.

const VIRTUAL = 'virtual:tp-smaa-area';
const TARGET = /[\\/]node_modules[\\/]postprocessing[\\/]build[\\/]index\.js$/;
const LITERAL = /var areaImageDataURL_default = ("data:image\/png;base64,[^"]+");/;
const USE = /areaImage\.src = areaImageDataURL_default;/g;
/** SMAAEffect and SMAAImageLoader */
const USES = 2;

/** @param {string} code postprocessing/build/index.js @returns {{code: string, picture: string} | null} null = an anchor moved */
function splitSmaaArea(code) {
	const literal = LITERAL.exec(code)?.[1];
	if (!literal || (code.match(USE) || []).length !== USES) return null;
	return {
		picture: literal,
		code: code
			.replace(LITERAL, 'var areaImageDataURL_default;')
			.replace(USE, `import('${VIRTUAL}').then((m) => { areaImage.src = m.default; }, (err) => console.warn('SMAA: the lookup picture did not load', err));`)
	};
}

/** the plugin (vite.config.ts): the client build only */
function smaaAreaPlugin() {
	const { readFileSync } = require('node:fs');
	let file = '';
	return {
		name: 'tp:smaa-area',
		apply: 'build',
		enforce: 'pre',
		resolveId: (source) => (source === VIRTUAL ? '\0' + VIRTUAL : null),
		load(id) {
			if (id !== '\0' + VIRTUAL) return null;
			return `export default ${splitSmaaArea(readFileSync(file, 'utf8')).picture};`;
		},
		transform(code, id, opts) {
			if (opts?.ssr || !TARGET.test(id)) return null;
			const res = splitSmaaArea(code);
			if (!res) this.error('smaa-area: postprocessing no longer has the lines this splits; see scripts/smaa-area.cjs');
			file = id;
			return { code: res.code, map: null };
		}
	};
}

module.exports = { splitSmaaArea, smaaAreaPlugin, VIRTUAL };
