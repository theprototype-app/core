// SPIKE mac-deform-lattice: helpers shared by the proof scripts (not a battery suite).
const path = require('path');
const fs = require('fs');
const h = require('../e2e/helpers.cjs');

const OUT = process.env.OUT_DIR || path.join(__dirname, '../../test-results/lattice-spike');
fs.mkdirSync(OUT, { recursive: true });

/** console lines that mean a broken program */
function watchConsole(page, bag) {
	page.on('console', (m) => {
		const t = m.text();
		// (three's own "THREE.TSL: x has been renamed" notices are not errors)
		if (/Shader Error|WebGLProgram|VALIDATE_STATUS|ERROR: 0:|redefinition|undeclared|WGSL|GPUValidation|Invalid ShaderModule|Error while parsing/i.test(t) && !/has been renamed/.test(t)) bag.push(t.slice(0, 1500));
	});
}

/** run an AI tool the way the assistant does */
const tool = (page, name, args) => page.evaluate(({ name, args }) => window.__tp.test.v1.aiTools.executeAiTool(name, args), { name, args });

/** create one primitive, returns its uuid */
async function primitive(page, spec) {
	const r = await tool(page, 'create_objects', { objects: [{ kind: 'primitive', ...spec }] });
	return r?.created?.[0]?.uuid ?? null;
}

/** wait n animation frames in the page */
const frames = (page, n = 3) =>
	page.evaluate(
		(n) =>
			new Promise((r) => {
				const step = () => (n-- > 0 ? requestAnimationFrame(step) : r(true));
				step();
			}),
		n
	);

/** a lattice facade call: mod = latticeActions | latticeRuntime | latticeEdit | latticeCore */
const lat = (page, mod, fn, ...args) =>
	page.evaluate(({ mod, fn, args }) => Promise.resolve(window.__tp.test.v1[mod][fn](...args)).then((v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)))), { mod, fn, args });

/** canvas screenshot into the report folder */
async function shot(page, name, clip) {
	const file = path.join(OUT, name + '.png');
	await page.screenshot({ path: file, ...(clip ? { clip } : {}) });
	return file;
}

/** look at a point from a place (the editor camera) */
const lookFrom = (page, from, at) =>
	page.evaluate(
		({ from, at }) =>
			new Promise((r) =>
				window.__tp.test.v1.globalCamera.subscribe((cam) => {
					const s = window.__tp.test.v1;
					cam.position.set(...from);
					cam.lookAt(...at);
					cam.updateMatrixWorld(true);
					// the orbit target follows, or the controls snap the view back on their next update
					s.orbitControls?.subscribe?.((oc) => {
						if (oc?.target) {
							oc.target.set(...at);
							oc.update?.();
						}
					})();
					r(true);
				})()
			),
		{ from, at }
	);

module.exports = { h, OUT, watchConsole, tool, primitive, frames, lat, shot, lookFrom };
