// The in-page half of the author build. The build runs INSIDE the app page (it needs the live
// scene, the exporter and the renderer), so each section file here is a plain function whose
// SOURCE TEXT is sent to the page. A section may use only its own locals and the shared bag `c`
// (no require, no names from this file); it reads what earlier sections left on `c` and leaves
// its own top-level names there for later ones. The last section returns the result.
const SECTIONS = [
	require('./01-setup.cjs'),
	require('./02-rounded-box.cjs'),
	require('./03-builders.cjs'),
	require('./04-finish-objects.cjs'),
	require('./05-environment.cjs'),
	require('./06-scene-extras.cjs'),
	require('./07-graphs.cjs'),
	require('./08-generate.cjs'),
	require('./09-export.cjs'),
	require('./10-thumbnail.cjs'),
	require('./11-reset.cjs')
];

/**
 * The function handed to `page.evaluate`: async, of `{d, music, sounds, humanTextKeys}`, running
 * every section in order over one shared bag. Playwright sends `String(fn)`, so it is built from
 * the joined source text (a bare source string would not be CALLED with the argument).
 */
function pageBuildFn() {
	const calls = SECTIONS.map((fn, i) => `${i === SECTIONS.length - 1 ? 'return ' : ''}await (${fn.toString()})(c);`);
	return new Function(`return async (args) => {\n\tconst c = { ...args };\n\t${calls.join('\n\t')}\n}`)();
}

module.exports = { pageBuildFn };
