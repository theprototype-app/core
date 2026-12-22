// WHAT AN ENGINE IS MADE WITH (engine.js loads it with the guest sources, off the boot path): a memory with a real
// maximum, a watch on every call into it, and a clock in its own loops.
//
// THE ENGINE'S OWN LOOPS LOOK AT THE CLOCK. The engine asks its interrupt handler every so many steps of guest code, and
// a step can be a built-in that works for as long as its input says. So the engine's WebAssembly gets a check of its
// own when it loads: every turn of a loop in it is counted, a large copy or fill counts by its length, and every
// few thousand the host's `tick` is called, which may throw (engine.js: the engine ends and is replaced, as after any throw).
//
// The engine file stays the published one (package-lock pins it); the check is added here, in memory, to its bytes. Only
// instructions are added: no function, type, import or export changes its number, so nothing else in it is touched. What
// this cannot read it refuses, and then no engine loads: an engine without the check never runs.

/** what the engine asks for at its start (its build's own number) */
const FIRST_MEMORY = 16 * 1024 * 1024;

/** The memory of one engine, with a real maximum. When it cannot grow (the maximum, or the device has no more) the
 * engine ends: nothing runs on in one that is half way out of memory.
 * @param {number} limit bytes @param {import('./engine.js').Life} of @param {() => any} runs whose code runs now
 * @param {(of: any) => void} die @param {Error} ended */
export function guestMemory(limit, of, runs, die, ended) {
	const memory = new WebAssembly.Memory({ initial: FIRST_MEMORY / 65536, maximum: (FIRST_MEMORY + limit) / 65536 });
	const grow = memory.grow.bind(memory);
	let misses = 0;
	const full = () => {
		of.asking = true;
		const at = of.table._malloc(limit / 8);
		of.asking = false;
		if (at) of.table._free(at);
		return !at;
	};
	memory.grow = (pages) => {
		if (of.dead || of.asking) throw ended;
		const who = runs();
		const sum = (of.took.get(who) ?? 0) + pages;
		try {
			const was = grow(pages);
			misses = 0;
			of.took.set(who, sum);
			if (memory.buffer.byteLength > (FIRST_MEMORY + limit) / 2) of.full = full;
			return was;
		} catch (error) {
			// the engine asks three times for one need, with 20, 10 and 5 % to spare
			if (++misses > 2) {
				of.took.set(who, sum);
				of.hog = who;
				// foreign code that had code made here take a good part of it is the one to stop; else who took most
				if (typeof who === 'string' || (!of.slot && sum * 65536 < limit / 16)) for (const [one, n] of of.took) if (one && n > (of.took.get(of.hog) ?? 0)) of.hog = one;
				die(of);
			}
			throw error;
		}
	};
	return memory;
}

/** Mark `of` dead when a call into the engine throws: guest errors come back as values, so a throw is the
 * host's own (a stack overflow, a trap). Only a flag is set here, the stack may be nearly used up. A dead engine
 * is not called, and what a call brings back from one that died in it is not used (a null pointer, for one).
 * @param {any} table @param {import('./engine.js').Life} of @param {(of: any) => void} die @param {Error} ended */
export function watched(table, of, die, ended) {
	for (const name of Object.keys(table)) {
		const fn = table[name];
		if (typeof fn !== 'function' || !/^(QTS_|_malloc$|_free$)/.test(name)) continue;
		table[name] = (/** @type {any[]} */ ...args) => {
			if (of.dead) throw ended;
			let out;
			try {
				out = fn(...args);
			} catch (error) {
				die(of);
				throw error;
			}
			// a null pointer that got past the memory's own check (its stack was used up): the caller would write there
			if (name === '_malloc' && !out && !of.asking) die(of);
			if (of.dead) throw ended;
			return out;
		};
	}
}

/** What the guest threw, as a host Error. Only `name`, `message` and `stack` are read, and only as text: the
 * thrown value may be any shape and any depth. @param {any} vm @param {any} handle @param {number} most the time one entry has (ms) */
export function hostError(vm, handle, most) {
	const kind = vm.typeof(handle);
	if ((kind !== 'object' && kind !== 'function') || vm.eq(handle, vm.null)) return new Error(String(vm.dump(handle)));
	const read = (/** @type {string} */ key) => {
		const h = vm.getProp(handle, key);
		try {
			const type = vm.typeof(h);
			return type === 'string' ? vm.getString(h) : type === 'number' ? String(vm.getNumber(h)) : undefined;
		} finally {
			h.dispose();
		}
	};
	const name = read('name');
	const message = read('message');
	const stack = read('stack');
	const interrupted = name === 'InternalError' && /interrupted/.test(message ?? '');
	const e = new Error(interrupted ? 'took longer than ' + most + ' ms (stopped)' : (message ?? '[object Object]'));
	e.name = interrupted ? 'Error' : (name ?? 'Error');
	if (interrupted) /** @type {any} */ (e).interrupted = true;
	if (stack) e.stack = e.name + ': ' + e.message + '\n' + stack;
	return e;
}

/** The engine looks for garbage in reference cycles when its own tally has grown by half, and that tally counts 8
 * bytes a block: a few large buffers in cycles would fill the memory before it looks. This makes it look: enough
 * small cycles, by syntax alone (a script may have replaced the built-ins); they go in the same look, so the next
 * one is as near. */
const SWEEP = 'for (let i = 0; i < 20000; i++) { const a = [0]; a[0] = a; }';

/** little room is left: have the engine look for garbage. What is left may all be in use: then not again for a while
 * @param {import('./engine.js').Guest} guest */
export function sweep(guest) {
	const of = guest.life;
	const t = performance.now();
	if (t < (of.notBefore ?? 0)) return;
	try {
		if (!of.full?.()) return;
		guest.valueOf(guest.vm.evalCode(SWEEP)).dispose();
		const now = performance.now();
		// a slot that fills its memory again at once pays for the time
		if (guest.slot && t - (of.sweptAt ?? 0) < 100) guest.slot.used += now - t;
		of.sweptAt = now;
		if (of.full()) of.notBefore = now + 1000;
	} catch {
		// no room even for this: the engine ended
	}
}

/** a message, not a timer: a hidden tab's timers wait a second @returns {Promise<void>} */
export const nextTask = () =>
	new Promise((done) => {
		const { port1, port2 } = new MessageChannel();
		port1.onmessage = () => (port1.close(), done());
		port2.postMessage(0);
	});

/** how long the interrupt handler has to stop an entry an engine's own loop saw past its deadline, before that engine ends (ms) */
const LATE_MS = 100;
/** An engine's own loops ask this every few thousand turns.
 * @param {import('./engine.js').Life} of @param {number} deadline @param {(of: any) => void} die @param {Error} ended */
export function tick(of, deadline, die, ended) {
	if (!of.dead) {
		const now = deadline > 0 ? performance.now() : 0;
		if (now <= deadline) return;
		// each engine on the stack gets its own time to stop
		if (of.lateFor !== deadline) (of.lateFor = deadline), (of.late = now);
		if (now - /** @type {number} */ (of.late) < LATE_MS) return;
		of.slowAt = now;
		die(of);
	}
	throw ended;
}

/** @type {Promise<any>} */
let turns = Promise.resolve();
/** what files asked for in one frame may take to start (ms) before the rest counts as any other time */
const STARTS_MOST_MS = 10000;
/** Run `start` (it starts foreign code of `slot`, at once) when it is its turn: one after the other, and in the next task or
 * frame when much of this one's time is used, so what loads together waits and is not refused. For the pause, all that was
 * asked for in one frame is one overrun, however many frames it is spread over. One that failed counts in full.
 * @template T @param {import('./engine.js').ForeignSlot} slot @param {() => T} start
 * @param {() => boolean} busy is much of this task's time used? @param {() => Promise<void> | null} taskEnd
 * @param {number} most a slot's time in one frame (ms) @param {number} long what counts as an overrun (ms)
 * @param {(slot: any, now: number) => void} overrun @returns {Promise<T>} */
export function inTurn(slot, start, busy, taskEnd, most, long, overrun) {
	if (!slot.batch || slot.batch.frame !== slot.frameAt) slot.batch = { frame: slot.frameAt, ms: 0, over: false };
	const batch = slot.batch;
	const turn = turns.then(async () => {
		// (a frame's time counts while frames run, as in slotGate)
		while (busy() || (!slot.paused && slot.used + (slot.starts ?? 0) > most && performance.now() - (slot.frameAt || 0) <= 100)) await (taskEnd() ?? nextTask());
		const before = slot.used;
		const out = start();
		const ms = slot.used - before;
		batch.ms += ms;
		// (less than an overrun stays with the slot's other time)
		if (batch.ms > long && batch.ms <= STARTS_MOST_MS) {
			slot.used = before;
			slot.starts = (slot.starts ?? 0) + ms;
			if (!batch.over) (batch.over = true), overrun(slot, performance.now());
		}
		return out;
	});
	turns = turn.catch(() => {});
	return turn;
}

/** Stop the code that broke the engine: the innermost foreign slot on the stack, else the innermost entry (foreign
 * code can use up the stack and then have the app call code made here); when it was time, the one that used most of it
 * itself. The entries around it get half of that, since the one that used up the stack may be calling another's code
 * again and again.
 * @param {import('./engine.js').Life} of @param {any[]} active @param {string[]} activeCode @param {number[]} activeAt
 * @param {(who: any, n: number) => void} stop @param {Set<any>} heavy */
export function blame(of, active, activeCode, activeAt, stop, heavy) {
	if (of.blamed) return;
	of.blamed = true;
	if (of.hog) return heavy.add(of.hog), stop(of.hog, 2);
	const whose = (/** @type {number} */ i) => active[i] ?? activeCode[i];
	let at = active.length - 1;
	if (of.slowAt) {
		let most = -1;
		for (let i = 0; i < active.length; i++) {
			const own = (i + 1 < active.length ? activeAt[i + 1] : of.slowAt) - activeAt[i];
			if (whose(i) && own > most) (most = own), (at = i);
		}
	} else {
		while (at >= 0 && !active[at]) at--;
		if (at < 0) for (at = active.length - 1; at >= 0 && !activeCode[at]; ) at--;
	}
	/** each slot or text once, however often it is on the stack @type {Map<any, number>} */
	const due = new Map();
	for (let i = 0; i < active.length; i++) {
		const who = whose(i);
		if (who && due.get(who) !== 2) due.set(who, i === at ? 2 : 1);
	}
	for (const [who, n] of due) stop(who, n);
}

/** loop turns between two looks at the clock (16 bytes of a large copy or fill count as one) */
const TURNS = 16384;
/** a function counts its own turns and hands them on this many at a time (a power of 2): most loops never touch memory for it */
const STEP = 64;
/** a copy or fill of this many bytes is large */
const LARGE = 1024;
/** the engine asks its interrupt handler every so many jumps and calls of guest code, whatever lies between two of
 * them: the published count, and the one it gets (code with few jumps ran for seconds) */
const POLL_WAS = 10000, POLL = 1024;
/** the import `tick` is called through: the interrupt handler's, with a runtime that cannot be (a null pointer) */
const INTERRUPT = 'i';

/** @param {number} n unsigned LEB128 */
function leb(n) {
	const out = [];
	do {
		out.push((n & 127) | (n > 127 ? 128 : 0));
		n >>>= 7;
	} while (n);
	return out;
}
/** @param {number} n signed LEB128 */
function sleb(n) {
	const out = [];
	for (;;) {
		const b = n & 127;
		n >>= 7;
		if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) return out.push(b), out;
		out.push(b | 128);
	}
}

/** @param {Uint8Array} src the engine's WebAssembly @returns {Uint8Array} the same with the check in every loop */
export function withClock(src) {
	let p = 8;
	const num = () => {
		let r = 0;
		for (let s = 0; ; s += 7) {
			const b = src[p++];
			if (b === undefined) throw new Error('the script engine file is not whole');
			r += (b & 127) * 2 ** s;
			if (b < 128) return r;
		}
	};
	const skip = () => {
		while (src[p++] > 127);
	};
	/** @type {{id: number, from: number, to: number}[]} */
	const parts = [];
	while (p < src.length) {
		const id = src[p++];
		const size = num();
		parts.push({ id, from: p, to: (p += size) });
		if (p > src.length) throw new Error('the script engine file is not whole');
	}
	const open = (/** @type {number} */ id) => {
		const part = parts.find((s) => s.id === id);
		if (!part) throw new Error('the script engine has no section ' + id);
		p = part.from;
		return { count: num(), rest: p, to: part.to };
	};

	const imports = open(2);
	let functions = 0;
	let interrupt = -1;
	for (let i = 0; i < imports.count; i++) {
		const module = num();
		p += module;
		const n = num();
		const name = String.fromCharCode(...src.subarray(p, p + n));
		p += n;
		const kind = src[p++];
		if (kind === 0) {
			if (name === INTERRUPT) interrupt = functions;
			functions++;
			skip();
		} else if (kind === 2) {
			const max = src[p++] & 1;
			skip();
			if (max) skip();
		} else throw new Error('the script engine has an import of kind ' + kind);
	}
	if (interrupt < 0) throw new Error('the script engine has no interrupt handler');

	const types = open(1);
	const defined = open(3);
	const globals = open(6);
	const code = open(10);
	const F = leb(globals.count);
	const charge = leb(functions + defined.count);
	const copy = leb(functions + defined.count + 1);
	const fill = leb(functions + defined.count + 2);
	// what every count ends with: if (…) charge()
	const CHARGE = [0x04, 0x40, 0x10, ...charge, 0x0b];
	// one turn, counted in the function's own `local`: if ((++local & (STEP - 1)) === 0) charge()
	const turn = (/** @type {number[]} */ local) => [0x20, ...local, 0x41, 1, 0x6a, 0x22, ...local, 0x41, ...sleb(STEP - 1), 0x71, 0x45, ...CHARGE];
	// F -= STEP; if (F < 0) { F = TURNS; tick() }
	const chargeBody = [0, 0x23, ...F, 0x41, ...sleb(STEP), 0x6b, 0x24, ...F, 0x23, ...F, 0x41, 0, 0x48, 0x04, 0x40, 0x41, ...sleb(TURNS), 0x24, ...F, 0x41, 0, 0x10, ...leb(interrupt), 0x1a, 0x0b, 0x0b];
	// (to, value or from, bytes): a large one costs F its bytes >>> 4 and is charged, then the instruction itself
	const bulk = (/** @type {number[]} */ op) => [0, 0x20, 2, 0x41, ...sleb(LARGE), 0x4f, 0x04, 0x40, 0x23, ...F, 0x20, 2, 0x41, 4, 0x76, 0x6b, 0x24, ...F, 0x10, ...charge, 0x0b, 0x20, 0, 0x20, 1, 0x20, 2, 0xfc, ...op, 0x0b];
	// built-ins can call each other with no loop (one Proxy inside another): a call through a pointer
	// is a turn. F -= 1; if (F < 0) charge()
	const NOW = [0x23, ...F, 0x41, 1, 0x6b, 0x24, ...F, 0x23, ...F, 0x41, 0, 0x48, ...CHARGE];
	const added = [chargeBody, bulk([10, 0, 0]), bulk([11, 0])];

	// how many parameters each function has: its locals are numbered after them
	/** @type {number[]} */
	const parameters = [];
	p = types.rest;
	for (let i = 0; i < types.count; i++) {
		if (src[p++] !== 0x60) throw new Error('the script engine has a type this cannot read');
		const n = num();
		parameters.push(n);
		p += n;
		const results = num();
		p += results;
	}
	/** @type {number[]} */
	const typeOf = [];
	p = defined.rest;
	for (let i = 0; i < defined.count; i++) typeOf.push(num());

	// The interpreter is the largest function by far. The loops around its table of instructions take one turn an
	// instruction and ask the handler themselves (counting them would cost a fifth of every script's speed); they are
	// found in a first pass over it. Its other loops are counted: how long they are is up to the script
	// (a name looked up along a chain of objects, or among names that share a place in a table)
	// Not counted: the flat ones before that table. They lay out the arguments and variables of a call that starts, 65,535 at most
	let interpreter = 0;
	p = code.rest;
	for (let i = 0, most = 0; i < code.count; i++) {
		const size = num();
		if (size > most) (most = size), (interpreter = i);
		p += size;
	}
	let polls = 0;
	/** where the interpreter's own two loops start @type {Set<number> | null} */
	let dispatch = null;
	/** its loops before those that write, with no loop or call inside @type {Set<number>} */
	const copies = new Set();
	/** @type {(Uint8Array | number[])[]} */
	const bodies = [];
	/** where each function charges, for the compiler: hardly ever (it then keeps that out of the loop's way: half the cost).
	 * A browser that does not know this section skips it @type {number[][]} */
	const hints = [];
	p = code.rest;
	for (let i = 0; i < code.count; i++) {
		const from = p;
		const size = num();
		const end = p + size;
		/** the interpreter's first pass @type {Set<number> | null} */
		const looking = i === interpreter && !dispatch ? new Set() : null;
		/** @type {(Uint8Array | number[])[]} */
		const body = [];
		const groups = num();
		const first = p;
		let locals = parameters[typeOf[i]];
		for (let n = groups; n > 0; n--) (locals += num()), p++;
		// (the interpreter gets no local: it is slower with one more)
		const CHECK = i === interpreter ? NOW : turn(leb(locals));
		let counts = false;
		const start = p;
		let kept = p;
		/** put `more` at `at`; the original goes on at `from` */
		const put = (/** @type {number} */ at, /** @type {number[]} */ more, from = at) => {
			body.push(src.subarray(kept, at), more);
			kept = from;
		};
		const check = (/** @type {number} */ at, more = CHECK, from = at) => ((counts = true), put(at, more, from));
		/** what is open around the instruction, innermost last: where a loop starts, 0 = a block @type {number[]} */
		const around = [];
		// (in the first pass) the last loop that opened, while nothing in it is a loop or a call; does it write?
		let flat = 0;
		let writes = false;
		const again = (/** @type {number} */ up) => {
			const loop = around[around.length - 1 - up];
			return loop > 0 && (i !== interpreter || !dispatch?.has(loop)) && !copies.has(loop);
		};
		while (p < end) {
			const at = p;
			const op = src[p++];
			if (op === 0x02 || op === 0x04) skip(), around.push(0);
			else if (op === 0x03) {
				skip();
				around.push(at);
				if (looking) flat = at, writes = false;
			} else if (op === 0x0b) {
				if (around.pop() === flat && flat && writes) copies.add(flat), (flat = 0);
			}
			else if (op === 0x0c) again(num()) && check(at);
			else if (op === 0x0d) {
				// only a turn that is taken counts: if (…) { check; go on }
				const up = num();
				if (again(up)) check(at, [0x04, 0x40, ...CHECK, 0x0c, ...leb(up + 1), 0x0b], p);
			} else if (op === 0x0e) {
				let any = false;
				const labels = num();
				for (let n = labels + 1; n > 0; n--) any = again(num()) || any;
				if (any) check(at);
				if (labels > 100) for (const loop of around) if (loop) looking?.add(loop);
			} else if (op === 0x10) skip(), (flat = 0);
			else if (op >= 0x20 && op <= 0x26) skip();
			else if (op === 0x41) {
				// the engine's own count is set again (a store): sooner
				if (num() === POLL_WAS && src[p] === 0x36) put(at, [0x41, ...sleb(POLL)], p), polls++;
			} else if (op === 0x42 || op === 0x3f || op === 0x40 || op === 0xd0 || op === 0xd2) skip();
			else if (op === 0x11) skip(), skip(), put(at, NOW), (flat = 0);
			else if (op >= 0x28 && op <= 0x3e) skip(), skip(), (writes ||= op >= 0x36);
			else if (op === 0x1c) for (let n = num(); n > 0; n--) p++;
			else if (op === 0x43) p += 4;
			else if (op === 0x44) p += 8;
			else if (op === 0xfc) {
				const sub = num();
				if (sub === 10) (p += 2), put(at, [0x10, ...copy], p);
				else if (sub === 11) p++, put(at, [0x10, ...fill], p);
				else if (sub > 7) throw new Error('the script engine has an instruction this cannot read (fc ' + sub + ')');
			} else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4) || op === 0xd1))
				throw new Error('the script engine has an instruction this cannot read (' + op.toString(16) + ')');
		}
		if (p !== end) throw new Error('the script engine has a function this cannot read');
		if (looking) {
			if (!looking.size) throw new Error('the script engine has no interpreter this can read');
			dispatch = looking;
			for (const loop of copies) if (loop > Math.min(...dispatch)) copies.delete(loop);
			p = from;
			i--;
			continue;
		}
		body.push(src.subarray(kept, end));
		// the count is one more local
		const own = src.subarray(first, start);
		const whole = joined(counts && i !== interpreter ? [leb(groups + 1), own, [1, 0x7f], ...body] : [leb(groups), own, ...body]);
		const rare = [];
		for (let at = whole.indexOf(0x04); at >= 0; at = whole.indexOf(0x04, at + 1)) if (CHARGE.every((b, k) => whole[at + k] === b)) rare.push([...leb(at), 1, 0]);
		if (rare.length) hints.push([...leb(functions + i), ...leb(rare.length), ...rare.flat()]);
		bodies.push(...sized([whole]));
	}
	if (!polls) throw new Error('the script engine does not ask its interrupt handler');
	for (const body of added) bodies.push(...sized([body]));

	/** what each changed section holds now @type {Record<number, (Uint8Array | number[])[]>} */
	const now = {
		1: [leb(types.count + 2), src.subarray(types.rest, types.to), [0x60, 0, 0], [0x60, 3, 0x7f, 0x7f, 0x7f, 0]],
		3: [leb(defined.count + 3), src.subarray(defined.rest, defined.to), leb(types.count), leb(types.count + 1), leb(types.count + 1)],
		6: [leb(globals.count + 1), src.subarray(globals.rest, globals.to), [0x7f, 1, 0x41, ...sleb(TURNS), 0x0b]],
		10: [leb(code.count + 3), ...bodies]
	};
	/** @type {(Uint8Array | number[])[]} */
	const out = [src.subarray(0, 8)];
	for (const { id, from, to } of parts) {
		if (id === 10) out.push([0], ...sized([leb(HINTS.length), HINTS, leb(hints.length), ...hints]));
		out.push([id], ...sized(now[id] ?? [src.subarray(from, to)]));
	}
	return joined(out);
}

/** the name of the section with the branch hints */
const HINTS = [...'metadata.code.branch_hint'].map((c) => c.charCodeAt(0));
/** @param {(Uint8Array | number[])[]} pieces */
const sized = (pieces) => [leb(pieces.reduce((n, b) => n + b.length, 0)), ...pieces];
/** @param {(Uint8Array | number[])[]} pieces */
function joined(pieces) {
	const out = new Uint8Array(pieces.reduce((n, b) => n + b.length, 0));
	let at = 0;
	for (const b of pieces) {
		out.set(b, at);
		at += b.length;
	}
	return out;
}

/** @param {string | null} url the engine's file (null: in Node, from the package) @returns {Promise<Uint8Array>} */
async function engineFile(url) {
	if (url) {
		const answer = await fetch(url);
		if (!answer.ok) throw new Error('the script engine did not load (' + answer.status + ')');
		return new Uint8Array(await answer.arrayBuffer());
	}
	const node = /** @type {any} */ (globalThis).process;
	const path = node.getBuiltinModule('node:module').createRequire(import.meta.url).resolve('@jitl/quickjs-wasmfile-release-sync/wasm');
	return new Uint8Array(node.getBuiltinModule('node:fs').readFileSync(path));
}

/** the engine with the check, compiled once a page: every engine is an instance of it @type {Promise<WebAssembly.Module> | null} */
let compiled = null;
/** @param {string | null} url as `engineFile` */
export const clockedEngine = (url) =>
	(compiled ??= engineFile(url)
		.then((bytes) => WebAssembly.compile(/** @type {any} */ (withClock(bytes))))
		.catch((error) => {
			compiled = null;
			throw error;
		}));

/** what quickjs-emscripten calls to make its instance @param {WebAssembly.Module} module
 * @param {() => boolean} over the runtime's interrupt handler, asked without the way through the library
 * @param {() => void} tick @param {(error: any) => void} failed it has no way to hear of a failure itself */
export const instantiateWith = (module, over, tick, failed) => (/** @type {any} */ imports, /** @type {(i: WebAssembly.Instance) => void} */ done) => {
	const env = Object.values(imports)[0];
	env[INTERRUPT] = (/** @type {number} */ rt) => (rt ? +over() : (tick(), 0));
	WebAssembly.instantiate(module, imports).then(done, failed);
	return {};
};
