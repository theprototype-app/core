// WHO COUNTS THE HAIR IN THE WAY (lazy, with hairStrands.js): one worker for all heads, as fur has its own (fur/furWork.js). It comes with the first head and goes with the last.
// A head has one letter of each kind out at a time (a count, its lights) and never waits for the answer: until it is there the last count stays. If the worker fails, every head counts on the page.
/** @typedef {{ answer: (letter: Float32Array, data: Uint16Array, good: boolean, light: boolean) => void, lost: () => void }} Desk */
/** @type {Worker | null} */
let worker = null;
/** @type {Map<number, { desk: Desk, since: number[] }>} */
const heads = new Map();
let failed = false;
/** no worker for pictures that must come out the same every time (tests that step the clock): counted on the page, as often as a worker would */
export let here = false;
let ids = 0;
/** @type {any} */
let idle;
/** ms it stays without a head: a slider that is dragged grows one after the other */
const IDLE = 5000;
/** ms an answer may take: a count is some 5 on a desktop */
const LONGEST = 5000;

/** @param {unknown} why */
function fire(why) {
	if (!worker) return;
	worker.terminate();
	worker = null;
	failed = true;
	console.log('the hair in the way is counted on the page, its worker failed:', why);
	const desks = [...heads.values()];
	heads.clear();
	for (const { desk } of desks) desk.lost();
}
function hire() {
	worker = new Worker(new URL('./hairCount.worker.js', import.meta.url), { type: 'module' });
	const mine = worker;
	worker.onmessage = (e) => {
		if (mine !== worker || e.data.up) return;
		if (e.data.error) return fire(e.data.error);
		const h = heads.get(e.data.id);
		if (!h) return; // that head has gone
		h.since[e.data.light ? 1 : 0] = 0;
		h.desk.answer(e.data.letter, e.data.data, e.data.good, !!e.data.light);
	};
	worker.onerror = (e) => mine === worker && fire(e.message || 'it did not start');
	worker.onmessageerror = () => mine === worker && fire('its answer could not be read');
}

/** A head comes. null = no worker on this page @param {import('./hairCounter.js').Head} head @param {Desk} desk */
export function toWorker(head, desk) {
	if (failed || here || typeof Worker === 'undefined') return null;
	const id = ++ids;
	clearTimeout(idle);
	try {
		if (!worker) hire();
		/** @type {Worker} */ (worker).postMessage({ id, head });
	} catch (error) {
		worker ? fire(error) : (failed = true);
		return null;
	}
	const mine = { desk, since: [0, 0] };
	heads.set(id, mine);
	return {
		/** both are handed over and come back with the answer @param {Float32Array} letter @param {Uint16Array} data @param {number} now ms @param {boolean} [light] the lights alone */
		ask(letter, data, now, light = false) {
			mine.since[light ? 1 : 0] = now;
			worker?.postMessage({ id, letter, data, light }, [letter.buffer, data.buffer]);
		},
		/** @param {number} now ms */
		late: (now) => void (mine.since.some((t) => t && now - t > LONGEST) && heads.has(id) && fire('it took too long')),
		leave() {
			if (!heads.delete(id)) return;
			worker?.postMessage({ id });
			if (heads.size) return;
			clearTimeout(idle);
			idle = setTimeout(() => {
				worker?.terminate();
				worker = null;
			}, IDLE);
		}
	};
}
/** @param {boolean | 'fresh'} on heads that come from now on count on the page; 'fresh' = every head anew in every picture, what all else is measured against */
export const countOnPage = (on) => void ([here, everyPicture] = [!!on, on === 'fresh']);
export let everyPicture = false;
/** (tests) */
export const hairWork = () => ({ up: !!worker, heads: heads.size, failed });
