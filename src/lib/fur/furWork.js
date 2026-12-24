// WHO GROWS THE COATS (lazy): two workers while there is something to grow, gone soon after.
/** @typedef {{ worker: Worker, busy: number }} Man */
/** @type {Man[]} */
let crew = [];
/** @type {Map<number, { done: (g: import('./furGrow.js').Grown | null) => void, who: Man }>} */
const open = new Map();
let next = 0;
/** @type {any} */
let idle;
const MEN = 2;
const IDLE = 15000;
const LONGEST = 60000;

/** the coat still grows, on the page, which stalls: that must not go unseen @param {unknown} why */
const say = (why) => console.log('fur grows on the page, its worker failed:', why);

const hire = () => {
	/** @type {Man} */
	const who = { worker: new Worker(new URL('./furGrow.worker.js', import.meta.url), { type: 'module' }), busy: 0 };
	who.worker.onmessage = (e) => {
		if (e.data.error) say(e.data.error);
		finish(e.data.id, e.data.grown ?? null);
	};
	who.worker.onerror = (e) => {
		say(e.message || 'it did not start');
		fire(who);
	};
	crew.push(who);
	return who;
};
/** it broke: what it had is grown on the page @param {Man} who */
function fire(who) {
	who.worker.terminate();
	crew = crew.filter((w) => w !== who);
	for (const [id, o] of [...open]) if (o.who === who) finish(id, null);
}
/** @param {number} id @param {import('./furGrow.js').Grown | null} grown */
function finish(id, grown) {
	const o = open.get(id);
	if (!o) return;
	open.delete(id);
	o.who.busy--;
	o.done(grown);
	clearTimeout(idle);
	if (!open.size)
		idle = setTimeout(() => {
			for (const w of crew) w.worker.terminate();
			crew = [];
		}, IDLE);
}

export const canWork = () => typeof Worker !== 'undefined';

/** @param {import('./furGrow.js').Job} job @returns {Promise<import('./furGrow.js').Grown | null>} null = no worker did it, grow it here */
export function growAway(job) {
	clearTimeout(idle);
	return new Promise((done) => {
		try {
			const free = crew.find((w) => !w.busy) ?? (crew.length < MEN ? hire() : crew.reduce((a, b) => (b.busy < a.busy ? b : a)));
			const id = ++next;
			open.set(id, { done, who: free });
			free.busy++;
			free.worker.postMessage({ id, job });
			setTimeout(() => open.has(id) && fire(free), LONGEST);
		} catch (error) {
			say(error);
			done(null);
		}
	});
}
