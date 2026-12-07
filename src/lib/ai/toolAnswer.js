// lane tool-always-answers: an AI tool call ALWAYS answers. A handler that throws, rejects, answers an error with no
// words or never settles comes back as {ok: false, error: '<tool>: <what failed> (<cause>)'}, logged once where it is
// turned into an answer (the layers above see an answer and stay quiet). Pure: no app imports, so agentCore (the
// connector and the agent package) and tools.js (the in-app assistant) wrap their calls with the same rule.

/** one call waits at most this long for its tool. Above every wait a tool means to make: take_photo {video} answers
 * after 100 s, a person's question with {wait} after 60 s, a fetch gives up after 20 s */
export const TOOL_TIME_LIMIT_MS = 150000;

/** @param {unknown} e what was thrown @returns {string} its words, never empty */
export function causeOf(e) {
	let s = '';
	try {
		if (e instanceof Error) s = e.message || e.name;
		else if (e && typeof e === 'object' && 'message' in e) s = String(/** @type {any} */ (e).message ?? '');
		else if (e !== undefined && e !== null) s = String(e);
	} catch {
		s = '';
	}
	s = s.trim();
	return s ? s.slice(0, 300) : 'no message';
}

/** @param {string} tool @param {string} what @param {string} cause */
export function failAnswer(tool, what, cause) {
	return { ok: false, error: tool + ': ' + what + ' (' + cause + ')' };
}

/** @param {string} tool @param {string} what @param {unknown} detail */
function warnOnce(tool, what, detail) {
	try {
		console.warn('[ai tool] ' + tool + ' ' + what, detail);
	} catch {
		/* a log never costs a call its answer */
	}
}

/**
 * A handler's answer as the caller gets it: an error with no words (`{error: ''}`, an Error object) would read as
 * success at the connector (`isError` tests the text), so it says which tool failed instead.
 * @param {string} tool @param {any} r
 */
export function settledAnswer(tool, r) {
	if (!r || typeof r !== 'object' || Array.isArray(r) || !('error' in r)) return r;
	const err = r.error;
	if (typeof err === 'string' && err.trim()) return r;
	if (err === undefined || err === null || err === false) return r;
	if (typeof err === 'object' && !(err instanceof Error)) return r; // a structured error ({code, message}) is the tool's own
	const cause = typeof err === 'string' ? 'no message' : causeOf(err);
	warnOnce(tool, 'answered an error with no words', err);
	return { ...r, ...failAnswer(tool, 'it failed', cause) };
}

/**
 * Run one tool call so that it answers: a throw (sync or async) and a call still running after `ms` become a plain
 * error answer. The work of a timed-out call is not stopped (it may still finish); the answer says to read before
 * calling again.
 * @param {string} tool the tool's name, as the answer names it
 * @param {() => any} fn the handler
 * @param {{ms?: number, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (t: any) => void, log?: (tool: string, what: string, detail: unknown) => void}} [opts]
 * @returns {Promise<any>}
 */
export function answerAlways(tool, fn, opts = {}) {
	const name = String(tool ?? '').trim() || 'tool';
	const log = opts.log ?? warnOnce;
	const work = new Promise((resolve) => resolve(fn())).then(
		(r) => settledAnswer(name, r),
		(e) => {
			log(name, 'stopped on an error', e);
			return failAnswer(name, 'it stopped on an error', causeOf(e));
		}
	);
	const ms = opts.ms ?? TOOL_TIME_LIMIT_MS;
	if (!(ms > 0) || !Number.isFinite(ms)) return work;
	const setTimer = opts.setTimer ?? ((f, t) => setTimeout(f, t));
	const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t));
	/** @type {any} */
	let timer = null;
	const late = new Promise((resolve) => {
		timer = setTimer(() => {
			log(name, 'took too long', ms + ' ms');
			const s = Math.round(ms / 1000);
			resolve({ ...failAnswer(name, 'took too long', 'no answer after ' + s + ' s; it may still finish, so read the scene before calling again'), timedOut: true });
		}, ms);
	});
	return Promise.race([work, late]).finally(() => clearTimer(timer));
}
