// build_with_code: the worker around one guest program (buildCodeRun.js says why). One message in, one out; the page
// terminates it after that.
import { runBuildProgram } from './buildCodeRun.js';

self.onmessage = async (event) => {
	/** @type {any} */
	let answer;
	try {
		answer = await runBuildProgram(event.data ?? {});
	} catch (error) {
		answer = { error: 'the program could not run: ' + String(/** @type {any} */ (error)?.message ?? error) };
	}
	/** @type {any} */ (self).postMessage(answer, answer.glb ? [answer.glb.buffer] : []);
};
