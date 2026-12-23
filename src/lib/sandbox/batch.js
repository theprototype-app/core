// ONE SMALL FUNCTION FROM THE SCENE, RUN OVER MANY ITEMS (`api.sandbox.batch`, sdk/sandbox.js). A module hands over a
// text, its items' columns of numbers once, and then a few numbers a frame; the text runs in the sandbox (engine.js)
// and one Float32Array comes back. Loaded by the first batch, never at boot.
//
// THE TEXT IS UNTRUSTED: it is saved with the scene and any peer may have written it. What holds it:
//   · THE ENGINE. Every batch runs in ONE engine of the kind for code from elsewhere (engine.js foreignSlot, the slot
//     'batch'), also when its text was written here. So the existing rules apply as they are: 32 MB, 250 ms an entry,
//     FOREIGN_FRAME_MS a frame over all batches together, the pause with its Resume notice, the wait for the library's
//     deny-list and the pause of removed code (an installed kit's that is removed, too). While the scene's text runs,
//     the engine gives it little room (CALL_MEMORY). A greedy text nearly always ends itself; one that still breaks the
//     engine pauses the batches, nothing else, and is not tried again.
//   · THE LANGUAGE AND THE REALM. Only a small part of JavaScript is let through, and it runs in a context of its own
//     with no host function and next to nothing in it (guestBatch.js says what and why).
//   · THE WAY BACK. The result is read from a buffer this file made and holds the handle of; its length is checked,
//     it is copied out before anything runs again, and every value must be a number within MAX_VALUE.
//
// ALL OR NOTHING. A run gives every item's numbers or null, never some of them. After an error or a timeout the batch
// is `off` until its text changes; while the app pauses code from elsewhere it is `paused`. The caller then shows its
// own normal motion. What a slow device does stays on that device: nothing here is sent.

import { get } from 'svelte/store';
import { frameExact } from '../recording/recordingStores.js';
import { Guest, uncharged, excusedHostWork, foreignSlot, removedSlots, sandboxLoadError, SandboxPaused, SandboxReset, pausedError, FOREIGN_FRAME_HARD_MS, FOREIGN_MEMORY_LIMIT, REMOVED_TEXT } from './engine.js';
import { originOf, foreignKeyOf } from './madeHere.js';
import { instrument } from '../loopGuard.js';
import { sceneClearHandlers } from '../sdk/registries.js';
import { BATCH_INTRINSICS, batchName, plainText, realmSource, itemSource } from './guestBatch.js';

/** characters of code */
export const MAX_CODE = 4000;
export const MAX_ITEMS = 10000;
/** columns in, columns out, parameters (each) */
export const MAX_COLUMNS = 24;
/** numbers one batch holds: items x (columns in + columns out) */
export const MAX_CELLS = 250000;
/** batches open on one page */
export const MAX_BATCHES = 16;
/** a value further from zero is refused, as NaN is */
export const MAX_VALUE = 1e6;
/** characters of a reason */
const MAX_REASON = 160;
/** bytes for one allocation while the scene's text runs, and 8 for each block the engine holds */
export const CALL_MEMORY = 384 * 1024;
/** the engine slot of the batches */
export const BATCH_SLOT = 'batch';

/** @typedef {'loading' | 'ready' | 'paused' | 'off' | 'closed'} BatchState */
/** @typedef {{code: string, items: number, input?: Record<string, ArrayLike<number>>, params?: string[], output: Record<string, number | string>}} BatchSpec */

/** @type {Set<Batch>} */
const open = new Set();
/** texts that ran into a time or memory limit: not tried again by a new batch either, until the scene is cleared @type {Map<string, string>} */
const stopped = new Map();

// Time over all batches: past FOREIGN_FRAME_HARD_MS in one frame no other starts. engine.js has the same gate for a
// slot while frames run; this one also holds when none have run for a while.
let spent = 0;
let frame = 0;
let ended = 0;
/** @param {any} slot @param {number} now */
function room(slot, now) {
	const at = slot.frameAt || frame;
	if (at !== frame || now - ended > 100) spent = 0;
	frame = at;
	return spent <= FOREIGN_FRAME_HARD_MS;
}

/** what the batches used of this frame does not count */
function forgive() {
	const slot = foreignSlot(BATCH_SLOT, 'Item code');
	if (slot?.key !== BATCH_SLOT) return;
	uncharged(slot.used);
	slot.used = 0;
}

/** one short plain line. The words may be the guest's own: show them as text @param {unknown} text */
const line = (text) =>
	String(text ?? '')
		.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ')
		.trim()
		.slice(0, MAX_REASON)
		.replace(/[\ud800-\udbff]$/, '');

/** a caller's mistake (the module's, not the scene's) @param {string} text @returns {never} */
const wrong = (text) => {
	throw new TypeError('sandbox.batch: ' + text);
};

/** @param {unknown} names @param {string} what @param {Set<string>} used */
function checkNames(names, what, used) {
	if (!Array.isArray(names) || names.length > MAX_COLUMNS) wrong('at most ' + MAX_COLUMNS + ' ' + what);
	for (const n of /** @type {unknown[]} */ (names)) {
		if (!batchName(n) || used.has(/** @type {string} */ (n))) wrong('"' + line(n) + '" cannot be a name here');
		used.add(/** @type {string} */ (n));
	}
	return /** @type {string[]} */ ([.../** @type {any} */ (names)]);
}

export class Batch {
	/** @type {BatchState} */
	state = 'loading';
	/** why it is not `ready`: one short line of plain text, '' when it is */
	reason = '';
	/** the names of the result's columns, in order @type {string[]} */
	columns;
	/** the text as the scene holds it: what the trust rules know it by */
	#code;
	/** the text that is compiled (plainText) */
	#text;
	#shape;
	/** the input columns, copied: a new engine is filled from them again @type {Float32Array[]} */
	#data;
	/** @type {Float32Array} */
	#result;
	/** the parameters `#result` was made with @type {number[] | null} */
	#made = null;
	/** @type {any} */
	#guest = null;
	/** its entry in the module's lifecycle registry, dropped when it is freed @type {() => void} */
	#release;

	/** @param {BatchSpec} spec @param {() => void} [release] */
	constructor(spec, release = () => {}) {
		const { code, items, input = {}, params = [], output } = spec ?? wrong('no spec');
		if (typeof code !== 'string') wrong('code is a text');
		if (!Number.isInteger(items) || items < 1 || items > MAX_ITEMS) wrong('items: 1 to ' + MAX_ITEMS);
		const used = new Set();
		const inputs = checkNames(Object.keys(input), 'input columns', used);
		const names = checkNames(params, 'params', used);
		this.columns = checkNames(Object.keys(output ?? {}), 'output columns', new Set());
		if (!this.columns.length) wrong('no output columns');
		if (items * (inputs.length + this.columns.length) > MAX_CELLS) wrong('at most ' + MAX_CELLS + ' numbers');
		const outputs = this.columns.map((n) => {
			const from = output[n];
			if (!(typeof from === 'number' ? Math.abs(from) <= MAX_VALUE : inputs.includes(from))) wrong('output ' + n + ': a number or an input column');
			return /** @type {[string, string | number]} */ ([n, from]);
		});
		this.#data = inputs.map((n) => {
			const column = Float32Array.from(input[n]);
			if (column.length !== items || !column.every((v) => Math.abs(v) <= MAX_VALUE)) wrong('input ' + n + ': ' + items + ' numbers');
			return column;
		});
		if (open.size >= MAX_BATCHES) wrong('at most ' + MAX_BATCHES + ' open at once');
		const read = code.length > MAX_CODE ? { error: 'the code is longer than ' + MAX_CODE + ' characters', line: 0 } : plainText(code);
		const named = (/** @type {string} */ n) => 'names' in read && read.names.has(n);
		this.#code = code;
		this.#text = 'text' in read ? read.text : '';
		this.#shape = { items, inputs, params: names, outputs, given: inputs.filter(named), set: this.columns.filter(named) };
		this.#result = new Float32Array(items * outputs.length);
		this.#release = release;
		open.add(this);
		if ('error' in read) this.#off(read.error, read.line);
		else if (!read.text.trim()) this.#off('there is no code');
		else if (stopped.has(code)) this.#off(stopped.get(code));
		else this.#start();
	}

	/** its engine starts to load; a text that may not run now says so at the first run */
	#start() {
		try {
			this.#slot();
		} catch {
			// asked again by run
		}
	}

	/** @param {unknown} reason @param {number} [row] the text's line */
	#off(reason, row = 0) {
		this.state = 'off';
		this.reason = line(reason).slice(0, MAX_REASON - 12) + (row > 0 ? ' (line ' + row + ')' : '');
		this.#free();
	}

	#free() {
		this.#guest?.dispose();
		this.#guest = this.#made = null;
	}

	/** the batches' slot, or null while the first engine loads. Throws when this text may not run now */
	#slot() {
		originOf(this.#code); // remembers a foreign text as foreign (madeHere.js), as every other compile does
		const kit = foreignKeyOf(this.#code);
		if (kit.item && removedSlots().includes(kit.key)) throw new SandboxPaused('', REMOVED_TEXT);
		const slot = foreignSlot(BATCH_SLOT, 'Item code');
		// past the cap of engines foreignSlot gives the shared one: CALL_MEMORY is not for the code that runs there
		if (slot && slot.key !== BATCH_SLOT) throw new SandboxPaused('', 'too much code from elsewhere runs on this page');
		return slot;
	}

	/**
	 * Every item's output for these parameters: `items` rows of `columns`, or null (see `state` and `reason`). The
	 * array is the batch's own and is written again by the next run. The same parameters give the same array back
	 * without running anything.
	 * @param {Record<string, number>} [values] @returns {Float32Array | null}
	 */
	run(values = {}) {
		if (this.state === 'off' || this.state === 'closed') return null;
		const given = this.#shape.params.map((n) => (Number.isFinite(values[n]) ? values[n] : wrong('param ' + n + ' is not a number')));
		if (this.#guest?.disposed) this.#free(); // its engine was replaced
		let guest = this.#guest;
		const begun = performance.now();
		const filming = get(frameExact);
		if (filming) forgive(); // the live frame before the first one
		try {
			const slot = this.#slot();
			if (slot && !filming && !room(slot, begun)) throw new SandboxPaused('', 'too much code for one frame');
			if (!guest) {
				if (slot?.paused) throw pausedError(slot);
				if (!slot?.rt) return this.#wait('loading', sandboxLoadError() ?? '');
				guest = this.#guest = newBatchGuest(slot, this.#code);
				guest.slotGate();
				guest.run(() => this.#build(guest));
				return this.#wait('loading', ''); // it runs from the next call on: starting is work enough for one frame
			}
			guest.slotGate();
			if (!this.#made || given.some((v, i) => !Object.is(v, this.#made?.[i]))) {
				this.#made = null;
				guest.run(() => this.#call(guest, given));
				this.#check();
				this.#made = given;
			}
			this.state = 'ready';
			this.reason = '';
			return this.#result;
		} catch (error) {
			return this.#failed(guest, error);
		} finally {
			ended = performance.now();
			// a video being made waits for its frames: there a slow text costs time, not the picture. The limit for one
			// call and the memory limit hold as ever
			if (filming) forgive();
			else spent += ended - begun;
		}
	}

	/** @param {BatchState} state @param {string} reason */
	#wait(state, reason) {
		this.state = state;
		this.reason = line(reason);
		return null;
	}

	/** Make the realm, fill it, compile the text in it. @param {any} guest */
	#build(guest) {
		const { given, params } = this.#shape;
		const guarded = instrument(this.#text);
		if ('error' in guarded) throw new Error(guarded.error);
		const vm = (guest.vm = guest.slot.rt.newContext({ intrinsics: BATCH_INTRINSICS }));
		/** @type {any[]} */
		const held = [];
		const hold = (/** @type {any} */ h) => (held.push(h), h);
		try {
			// the app's own source and the module's numbers: not charged to the scene's code (engine.js excusedHostWork)
			const [make, ...buffers] = excusedHostWork(() => [
				hold(guest.valueOf(vm.evalCode(realmSource(this.#shape), 'realm.js'))),
				...this.#data.map((column) => hold(vm.newArrayBuffer(column.buffer)))
			]);
			let item;
			const body = guarded.loops ? guarded.code : '\n' + this.#text; // no loop, no counter: the same lines
			small(guest, () => void (item = hold(guest.valueOf(vm.evalCode(itemSource(body, given, params), 'item.js')))));
			const out = vm.newArrayBuffer(this.#result.buffer);
			guest.entries.set('out', out); // freed with the guest
			guest.entries.set('run', guest.valueOf(vm.callFunction(make, vm.undefined, [item, ...buffers, out])));
		} finally {
			if (!guest.life.dead) for (const h of held) h.dispose();
		}
	}

	/** One call: the parameters in, the loop inside, the buffer out in one copy. @param {any} guest @param {number[]} given */
	#call(guest, given) {
		const vm = guest.vm;
		const args = given.map((v) => vm.newNumber(v));
		try {
			small(guest, () => guest.valueOf(vm.callFunction(guest.entries.get('run'), vm.undefined, args)).dispose());
		} finally {
			if (!guest.life.dead) for (const h of args) h.dispose();
		}
		const bytes = vm.getArrayBuffer(guest.entries.get('out'));
		try {
			if (bytes.value.byteLength !== this.#result.byteLength) throw new Error('the result has the wrong length');
			new Uint8Array(this.#result.buffer).set(bytes.value);
		} finally {
			bytes.dispose();
		}
	}

	#check() {
		const r = this.#result;
		for (let i = 0; i < r.length; i++)
			if (!(r[i] >= -MAX_VALUE && r[i] <= MAX_VALUE)) {
				const n = this.columns.length;
				throw new Error('out.' + this.columns[i % n] + ' is not a usable number (item ' + Math.floor(i / n) + ')');
			}
	}

	/** @param {any} guest @param {any} error @returns {null} */
	#failed(guest, error) {
		// the text broke its engine: engine.js has replaced it, and paused the slot
		if (guest && guest.life.dead) {
			this.#stop('it used too much memory');
			return null;
		}
		if (error?.interrupted) {
			this.#stop(error.message);
			return null;
		}
		// the app holds this code, or starts its engine again: nothing the text did just now
		if (error instanceof SandboxPaused || error instanceof SandboxReset) {
			if (guest && !guest.entries.size) this.#free(); // it was not built
			return this.#wait('paused', error.message);
		}
		// the body starts on line 2, after the loop guard's own line
		const at = /item\.js:(\d+)/.exec(String(error?.stack ?? ''));
		const name = error?.name && error.name !== 'Error' ? error.name + ': ' : '';
		this.#off(outOfMemory(error) ? 'it used too much memory' : name + (error?.message ?? error), at ? Number(at[1]) - 2 : 0);
		return null;
	}

	/** @param {string} reason */
	#stop(reason) {
		if (stopped.size > 200) stopped.clear();
		stopped.set(this.#code, reason);
		this.#off(reason);
	}

	/** Free it. */
	dispose() {
		open.delete(this);
		this.#release();
		this.state = 'closed';
		this.reason = '';
		this.#free();
		this.#data = [];
	}
}

/**
 * A guest of `slot` WITHOUT the bridge: engine.js's Guest puts its one host function into every context it makes, and
 * a batch must have none. So the object is made here, with Guest's methods (the deadline, the slot's clock and gate,
 * the end of a broken engine, dispose) and an empty table of host functions; its context is made inside `run`.
 * @param {any} slot @param {string} source the text, for the check of removed code
 */
function newBatchGuest(slot, source) {
	return Object.assign(Object.create(Guest.prototype), { slot, source, running: '', life: slot.life, gone: false, vault: null, entries: new Map(), hostFns: new Map(), vm: { dispose() {} } });
}

/** Makes the engine look for garbage (it does that by its own tally only, engine.js SWEEP), so that what earlier texts and
 * freed batches left behind is not counted against the text that runs now. */
const SWEEP = 'for (let i = 0; i < 40000; i++) { const a = [0]; a[0] = a; }';
/** did it run out of CALL_MEMORY? With no room for the error itself the engine throws null, which no text can do @param {any} error */
const outOfMemory = (error) => error?.message === 'null' || /^out of memory/.test(error?.message);

/** The scene's text runs: with CALL_MEMORY; out of it, once more after the garbage is gone. @param {any} guest @param {() => void} fn */
function small(guest, fn) {
	const rt = guest.slot.rt;
	const go = () => {
		rt.setMemoryLimit(CALL_MEMORY);
		try {
			fn();
		} finally {
			if (!guest.life.dead) rt.setMemoryLimit(FOREIGN_MEMORY_LIMIT);
		}
	};
	try {
		go();
	} catch (error) {
		if (guest.life.dead || !outOfMemory(error)) throw error;
		guest.valueOf(guest.vm.evalCode(SWEEP)).dispose();
		go();
	}
}

/** a cleared scene takes its batches with it */
sceneClearHandlers.push(() => {
	for (const b of [...open]) b.dispose();
	stopped.clear();
});

/** sdk/sandbox.js @param {BatchSpec} spec @param {() => void} release forgets the module's registry entry */
export function openBatch(spec, release) {
	try {
		return new Batch(spec, release);
	} catch (error) {
		release();
		throw error;
	}
}

/** tests */
export const openBatches = () => open.size;
