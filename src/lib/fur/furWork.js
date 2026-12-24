// WHO GROWS THE COATS (lazy): two workers while there is something to grow, gone soon after. Each has one job at a time and there is no
// queue: who finds both busy asks again when one is done, so a setting that keeps changing leaves no pile of old jobs behind.
/** null = it could not be grown: no coat. undefined = no worker started: ask again, workers() says what now @typedef {import('./furGrow.js').Ready | null | undefined} Answer */
/** @typedef {{ worker: Worker, up: boolean, job: { done: (a: Answer) => void, timer: any } | null }} Man up = its script has run */
/** @type {Man[]} */
let crew = [];
/** workers that never started: one may be a file that did not arrive, two are a page without workers */
let failed = 0;
/** @type {any} */
let idle;
const MEN = 2;
const IDLE = 15000;
/** ms one coat may take: a horse is 0.6 s on a desktop and 1.9 s on a phone */
const LONGEST = 30000;

/** @param {Man} who @param {Answer} answer */
function finish(who, answer) {
	const job = who.job;
	if (!job) return;
	who.job = null;
	clearTimeout(job.timer);
	clearTimeout(idle);
	if (crew.every((w) => !w.job))
		idle = setTimeout(() => {
			for (const w of crew) w.worker.terminate();
			crew = [];
		}, IDLE);
	job.done(answer);
}
/** @param {Man} who @param {unknown} why */
function fire(who, why) {
	who.worker.terminate();
	crew = crew.filter((w) => w !== who);
	if (!who.up) failed++;
	console.log(who.up ? 'fur could not grow:' : failed > 1 ? 'fur grows on the page, its worker did not start:' : 'the fur worker did not start, once more:', why);
	finish(who, who.up ? null : undefined);
}
function hire() {
	/** @type {Man} */
	const who = { worker: new Worker(new URL('./furGrow.worker.js', import.meta.url), { type: 'module' }), up: false, job: null };
	who.worker.onmessage = (e) => {
		if (e.data.up) return void (who.up = true);
		if (e.data.error) console.log('fur could not grow:', e.data.error);
		finish(who, e.data.grown ?? null);
	};
	who.worker.onerror = (e) => fire(who, e.message || 'it failed');
	who.worker.onmessageerror = () => fire(who, 'its answer could not be read');
	crew.push(who);
	return who;
}

/** can a job start now @returns {'free' | 'busy' | 'none'} none = this page has no workers */
export const workers = () => (failed > 1 || typeof Worker === 'undefined' ? 'none' : crew.length < MEN || crew.some((w) => !w.job) ? 'free' : 'busy');

/** Only when workers() says free. @param {import('./furGrow.js').Job} job handed over: its arrays are gone afterwards @param {ArrayBuffer[]} buffers of them @returns {Promise<Answer>} */
export const growAway = (job, buffers) => new Promise((done) => start(job, buffers, done));
/** apart, so that the clock does not keep the job @param {(a: Answer) => void} done */
const clock = (/** @type {Man} */ who, done) => ({ done, timer: setTimeout(() => late(who), LONGEST) });
/** a page that slept finds the clock run out and the answer waiting: that one is read first @param {Man} who */
function late(who) {
	const { job } = who;
	if (job) job.timer = setTimeout(() => who.job === job && fire(who, 'it took too long'), 200);
}
/** @param {import('./furGrow.js').Job} job @param {ArrayBuffer[]} buffers @param {(a: Answer) => void} done */
function start(job, buffers, done) {
	/** @type {Man} */
	let who;
	try {
		who = crew.find((w) => !w.job) ?? hire();
	} catch (error) {
		failed = 2;
		console.log('fur grows on the page, no worker here:', error);
		return done(undefined);
	}
	clearTimeout(idle); // or the crew goes home in the middle of it
	who.job = clock(who, done);
	try {
		who.worker.postMessage({ job }, buffers);
	} catch (error) {
		console.log('fur could not grow:', error);
		finish(who, null);
	}
}
