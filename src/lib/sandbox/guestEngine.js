// WHAT AN ENGINE IS MADE WITH (engine.js loads it with the guest sources, off the boot path): a memory with a real
// maximum, and a clock in its own loops.
//
// THE ENGINE'S OWN LOOPS LOOK AT THE CLOCK. The engine asks its interrupt handler every 10,000 steps of guest code, and
// a step can be a built-in that works for as long as its input says. So the engine's WebAssembly gets a check of its
// own when it loads: every loop in it counts down one shared counter, a bulk copy or fill counts by its length, and at
// zero the host's `tick` is called, which may throw (engine.js: the engine ends and is replaced, as after any throw).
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

/** loop turns between two looks at the clock (a bulk copy of 16 bytes counts as one) */
const TURNS = 50000;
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
	const refuel = leb(functions + defined.count);
	const copy = leb(functions + defined.count + 1);
	const fill = leb(functions + defined.count + 2);
	// F -= 1; if (F < 0) refuel()
	const CHECK = [0x23, ...F, 0x41, 1, 0x6b, 0x24, ...F, 0x23, ...F, 0x41, 0, 0x48, 0x04, 0x40, 0x10, ...refuel, 0x0b];
	// (to, value or from, bytes): F -= bytes >>> 4, the check, then the instruction itself
	const bulk = (/** @type {number[]} */ op) => [0, 0x23, ...F, 0x20, 2, 0x41, 4, 0x76, 0x6b, 0x24, ...F, ...CHECK, 0x20, 0, 0x20, 1, 0x20, 2, 0xfc, ...op, 0x0b];
	const added = [
		[0, 0x41, ...sleb(TURNS), 0x24, ...F, 0x41, 0, 0x10, ...leb(interrupt), 0x1a, 0x0b],
		bulk([10, 0, 0]),
		bulk([11, 0])
	];

	/** @type {(Uint8Array | number[])[]} */
	const bodies = [];
	p = code.rest;
	for (let i = 0; i < code.count; i++) {
		const size = num();
		const end = p + size;
		/** @type {(Uint8Array | number[])[]} */
		const body = [];
		let kept = p;
		const put = (/** @type {number} */ upTo, /** @type {number[]} */ more) => {
			body.push(src.subarray(kept, upTo), more);
			kept = p;
		};
		for (let n = num(); n > 0; n--) skip(), p++; // locals
		while (p < end) {
			const at = p;
			const op = src[p++];
			if (op === 0x03) skip(), put(p, CHECK);
			else if (op === 0x02 || op === 0x04 || op === 0x0c || op === 0x0d || op === 0x10 || (op >= 0x20 && op <= 0x26)) skip();
			else if (op === 0x41 || op === 0x42 || op === 0x3f || op === 0x40 || op === 0xd0 || op === 0xd2) skip();
			else if (op === 0x11 || (op >= 0x28 && op <= 0x3e)) skip(), skip();
			else if (op === 0x0e) for (let n = num() + 1; n > 0; n--) skip();
			else if (op === 0x1c) for (let n = num(); n > 0; n--) p++;
			else if (op === 0x43) p += 4;
			else if (op === 0x44) p += 8;
			else if (op === 0xfc) {
				const sub = num();
				if (sub === 10) (p += 2), put(at, [0x10, ...copy]);
				else if (sub === 11) p++, put(at, [0x10, ...fill]);
				else if (sub > 7) throw new Error('the script engine has an instruction this cannot read (fc ' + sub + ')');
			} else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4) || op === 0xd1))
				throw new Error('the script engine has an instruction this cannot read (' + op.toString(16) + ')');
		}
		if (p !== end) throw new Error('the script engine has a function this cannot read');
		body.push(src.subarray(kept, end));
		bodies.push(...sized(body));
	}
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
	for (const { id, from, to } of parts) out.push([id], ...sized(now[id] ?? [src.subarray(from, to)]));
	return joined(out);
}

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

/** what quickjs-emscripten calls to make its instance @param {WebAssembly.Module} module @param {() => void} tick
 * @param {(error: any) => void} failed it has no way to hear of a failure itself */
export const instantiateWith = (module, tick, failed) => (/** @type {any} */ imports, /** @type {(i: WebAssembly.Instance) => void} */ done) => {
	const env = Object.values(imports)[0];
	const ask = env[INTERRUPT];
	env[INTERRUPT] = (/** @type {number} */ rt) => (rt ? ask(rt) : (tick(), 0));
	WebAssembly.instantiate(module, imports).then(done, failed);
	return {};
};
