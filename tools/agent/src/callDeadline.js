// lane bridge-call-deadline: the agent package waits for the page above the page's own limit. The app answers any
// tool within 155 s (agentCore.run, lane tool-always-answers); a page that never answers (hung, crashed tab, a wedged
// evaluate) must still give the caller {ok: false, timedOut: true, error naming the tool}, so the call ends and
// whatever waits behind it moves on. Pure: no imports, timers injectable.

/** above the page's 155 s, so the page's own answer wins when it comes */
export const EXEC_DEADLINE_MS = 165000;
/** the page's plain reads (status, tools, systemPrompt) answer at once; a minute is generous */
export const READ_DEADLINE_MS = 60000;

/**
 * @param {string} tool the tool (or page method) the answer names
 * @param {Promise<any> | (() => Promise<any>)} work
 * @param {{ms?: number, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (t: any) => void, log?: (line: string) => void}} [opts]
 * @returns {Promise<any>} the work's answer, or the timed-out answer; a later answer or failure of the work is logged and dropped
 */
export function withDeadline(tool, work, opts = {}) {
	const ms = opts.ms ?? EXEC_DEADLINE_MS;
	const log = opts.log ?? ((/** @type {string} */ l) => { try { console.warn(l); } catch {} });
	const name = String(tool ?? '').trim() || 'tool';
	const p = typeof work === 'function' ? Promise.resolve().then(work) : Promise.resolve(work);
	if (!(ms > 0) || !Number.isFinite(ms)) return p;
	const setTimer = opts.setTimer ?? ((f, t) => setTimeout(f, t));
	const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t));
	return new Promise((resolve, reject) => {
		let done = false;
		/** @type {any} */
		let timer = null;
		timer = setTimer(() => {
			if (done) return;
			done = true;
			const s = Math.round(ms / 1000);
			log('[bridge] ' + name + ': the page gave no answer after ' + s + ' s');
			resolve({
				ok: false,
				timedOut: true,
				error: name + ': the page gave no answer after ' + s + ' s; the work may still finish, so read the scene before calling again'
			});
		}, ms);
		p.then(
			(r) => {
				if (done) return log('[bridge] ' + name + ': a late answer came after the time limit and was dropped');
				done = true;
				clearTimer(timer);
				resolve(r);
			},
			(e) => {
				if (done) return log('[bridge] ' + name + ': a late failure came after the time limit and was dropped: ' + String(e?.message ?? e).split('\n')[0].slice(0, 200));
				done = true;
				clearTimer(timer);
				reject(e);
			}
		);
	});
}
