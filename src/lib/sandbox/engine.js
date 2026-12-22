// 69 T1 — THE GUEST ENGINE: scene-carried code (Script nodes, built-in code, behaviour files, HUD
// custom elements) runs in a separate JavaScript engine — QuickJS compiled to WebAssembly — instead
// of the app's own realm. A LEAF (no svelte, no three, no app state).
//
// WHY AN ENGINE AND NOT AN IFRAME. The guest has no window, document, storage, cookies, network
// (fetch / XHR / WebSocket / WebRTC), import() or a path to the app realm: it holds exactly the
// functions a host hands it, and every value crosses as a COPY (JSON). And it is SYNCHRONOUS, which
// is what the script API and the kit have always been — a value script feeds the same tick, a rule
// reads `kit.score.total()` right after `kit.score.add(1)` — so the games keep their semantics.
// An iframe or a Worker would have made all of that a message one frame late.
//
// THE BRIDGE. Each guest context gets ONE host function, `__host(op, json) -> json`, and the host
// calls into the guest through globals the prelude defines. Everything is JSON both ways:
//   · `{v: value}` wraps a value (so `undefined` survives as an absent key);
//   · a FUNCTION crossing either way becomes a handle — `{f<tag>: id}` for a guest function the host
//     may call back (a kit listener, an `after` closure), `{h<tag>: id}` for a host function the guest
//     may call (the `off` a listener returns). A host stub of a guest function releases its id when
//     the stub is garbage-collected;
//   · every JSON the guest hands back is parsed with `__proto__` keys DROPPED — guest output is
//     untrusted data and is applied to host objects only through allowlists.
//
// LIVENESS. A deadline per outermost entry (the runtime's interrupt handler) stops a guest that runs
// away however it does it — a loop the loop guard cannot see, a deep recursion, a huge string — and
// the runtime has a memory and a stack limit. The thrown error says what happened.
//
// MEMORY. The engine's own limit (`setMemoryLimit`) only refuses ONE allocation larger than it: this build cannot
// ask the allocator how large a block is, so its tally is 8 bytes per block. The limit that holds is the maximum
// of the WebAssembly memory an engine runs in (`guestMemory`), so whoever has a limit of its own has an ENGINE of
// its own: one for the code made here, one for each foreign slot. Code that reaches its maximum ends its engine
// (below), which also gives the memory back: a WebAssembly memory never shrinks.
//
// A BROKEN ENGINE IS REPLACED. The engine's own stack check cannot see every kind of recursion (its parser and
// its JSON use the browser's stack), and an exception that leaves the engine unwinds it without cleanup: its
// state is unknown after that, for every context in it. So ANY throw out of an engine function marks that engine dead
// (`watched`): what still runs in it is interrupted, no guest of it is called again, and a new one is loaded
// (`replaceDead`). The callers see what they see while the engine loads the first time: scripts compile again
// on demand, HUD and panel guests are built on the next call, behaviours reload (onSandboxReset). The code that
// did it is stopped (`blame`), so it cannot do it again. The size limits below (`nestedTooDeep`, the guest's
// `text`) only keep ordinary mistakes from getting that far.

import { nestedPast } from '../loopGuard.js';

/** the most a single outermost guest entry may run (ms) before it is interrupted */
export const ENTRY_DEADLINE_MS = 250;
/** the guest heap limit (bytes) — shared by every context made here */
export const MEMORY_LIMIT = 256 * 1024 * 1024;
/** what the engine asks for at its start (its build's own number) */
const FIRST_MEMORY = 16 * 1024 * 1024;
// the engine's own stack check must fire BEFORE the browser's: it measures the engine's stack, the browser
// limits its own, and a browser overflow (RangeError "Maximum call stack size exceeded") unwinds through the
// engine without cleanup and leaves the whole runtime undefined for every later call. Measured (V8): at
// 192 KB plain recursion stops cleanly at ~1000 frames, at 256 KB the browser's limit wins. 128 KB keeps
// a margin (~680 plain frames, ~280 through a built-in); scene code gets a catchable "stack overflow".
const STACK_LIMIT = 128 * 1024;

/** boot-diet-191: the guest sources (guestSources.js), loaded with the engine and set BEFORE its runtime @type {any} */
let sources = null;
/** @type {string | null} */
let loadError = null;

/** One engine's life: `dead` once an exception left it or it ran out of memory, `blamed` once the code that did it
 * is known. `slot`: the foreign slot it belongs to; `took`: how much each code had it grow by; `hog`: who filled it;
 * `full`: set once it grew past half: is less than an eighth of the limit free? `asking`: `full` only asks, nothing grows
 * @typedef {{dead: boolean, blamed: boolean, slot: ForeignSlot | null, took: Map<any, number>, table?: any, hog?: any, full?: () => boolean, asking?: boolean, sweptAt?: number, notBefore?: number}} Life */
/** where an engine lives: its runtime (one heap, one interrupt handler), its life, its load
 * @typedef {{rt: any, life: Life | null, loading: Promise<any> | null, retryAt?: number}} Seat */
/** the engine of the code made here @type {Seat} */
const home = { rt: null, life: null, loading: null };
/** which life a runtime belongs to @type {WeakMap<any, Life>} */
const lifeOf = new WeakMap();
/** an engine died and is not replaced yet */
let broken = false;
/** @param {Life} of */
function die(of) {
	of.dead = broken = true;
}
let depth = 0;
let deadline = 0;
/** the entry deadline here: ENTRY_DEADLINE_MS, always, on a page (setWorkerDeadline) */
let entryMs = ENTRY_DEADLINE_MS;

/**
 * build_with_code: a longer entry deadline, ONLY where no page can freeze: a dedicated worker (its owner also
 * terminates it), or node (tests). On a page this throws and the 250 ms stand.
 * @param {number} ms
 */
export function setWorkerDeadline(ms) {
	if (typeof window !== 'undefined' || typeof document !== 'undefined') throw new Error('the entry deadline is fixed on a page');
	if (!(ms > 0 && ms <= 60_000)) throw new Error('the entry deadline: 1 to 60000 ms');
	entryMs = ms;
}

/** thrown out of a dead engine: made once, the stack may be nearly used up when it is needed */
const ENDED = new Error('the engine ended');

/** Mark `of` dead when a call into the engine throws: guest errors come back as values, so a throw is the
 * host's own (a stack overflow, a trap). Only a flag is set here, the stack may be nearly used up. A dead engine
 * is not called, and what a call brings back from one that died in it is not used (a null pointer, for one).
 * @param {any} table @param {Life} of */
function watched(table, of) {
	for (const name of Object.keys(table)) {
		const fn = table[name];
		if (typeof fn !== 'function' || !/^(QTS_|_malloc$|_free$)/.test(name)) continue;
		table[name] = (/** @type {any[]} */ ...args) => {
			if (of.dead) throw ENDED;
			let out;
			try {
				out = fn(...args);
			} catch (error) {
				die(of);
				throw error;
			}
			// a null pointer that got past the memory's own check (its stack was used up): the caller would write there
			if (name === '_malloc' && !out && !of.asking) die(of);
			if (of.dead) throw ENDED;
			return out;
		};
	}
}

/** The memory of one engine, with a real maximum. When it cannot grow (the maximum, or the device has no more) the
 * engine ends: nothing runs on in one that is half way out of memory.
 * @param {number} limit bytes @param {Life} of */
function guestMemory(limit, of) {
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
		if (of.dead || of.asking) throw ENDED;
		// many pieces of code share the engine of the code made here: as in `blame`, the innermost foreign slot, else the innermost text
		const who = of.slot ?? active.filter(Boolean).pop() ?? activeCode.filter(Boolean).pop() ?? '';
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

/** @type {Set<() => void>} */
const resetListeners = new Set();
/** the engine was replaced: every compiled thing is gone, build it again @param {() => void} fn @returns {() => void} */
export function onSandboxReset(fn) {
	resetListeners.add(fn);
	return () => resetListeners.delete(fn);
}
function tellReset() {
	for (const fn of [...resetListeners]) {
		try {
			fn();
		} catch (error) {
			console.log('sandbox: reset listener', String(error));
		}
	}
}

/** let go of the dead engines; the one of the code made here loads again now, a slot's when its code next runs */
function replaceDead() {
	if (!broken) return;
	broken = false;
	for (const seat of [home, ...slots.values()]) {
		if (!seat.life?.dead) continue;
		blame(seat.life);
		seat.rt = seat.life = seat.loading = null;
		if (seat !== home) /** @type {ForeignSlot} */ (seat).stale = true;
	}
	if (!home.rt) load(home).catch(() => {}); // sandboxNow tries again
	for (const slot of slots.values()) {
		if (slot.tell) tellPaused(slot);
		slot.tell = false;
	}
	tellReset();
}

/** code texts stopped for breaking the engine (2 and up), until the code changes @type {Map<string, number>} */
const strikes = new Map();
/** @param {string} code */
export const codeStopped = (code) => (strikes.get(code) ?? 0) > 1;

/** Stop the code that broke the engine: the innermost foreign slot on the stack, else the innermost entry (foreign
 * code can use up the stack and then have the app call code made here). The entries around it get half of that,
 * since the one that used up the stack may be calling another's code again and again.
 * @param {Life} of */
function blame(of) {
	if (of.blamed) return;
	if (of.hog) {
		of.blamed = true;
		heavy.add(of.hog);
		stop(of.hog, 2);
		return;
	}
	let at = active.length - 1;
	while (at >= 0 && !active[at]) at--;
	if (at < 0) for (at = active.length - 1; at >= 0 && !activeCode[at]; ) at--;
	/** each slot or text once, however often it is on the stack @type {Map<any, number>} */
	const due = new Map();
	for (let i = 0; i < active.length; i++) {
		const who = active[i] ?? activeCode[i];
		if (who && due.get(who) !== 2) due.set(who, i === at ? 2 : 1);
	}
	for (const [who, n] of due) stop(who, n);
	of.blamed = true;
}
/** @param {any} who a code text or a foreign slot @param {number} n strikes, 2 stop it */
function stop(who, n) {
	if (typeof who === 'string') strikes.set(who, (strikes.get(who) ?? 0) + n);
	// stale: what cannot start while it is paused is built at Resume, also when its own engine is whole
	else if ((who.strikes = (who.strikes ?? 0) + n) > 1 && !who.paused) who.paused = who.tell = who.stale = true;
}
/** the code texts and slots stopped for their memory @type {Set<any>} */
const heavy = new Set();
/** why it is stopped @param {any} who a code text or a foreign slot */
export const pausedText = (who) => (heavy.has(who) ? 'paused: it used too much memory' : PAUSED_TEXT);

/** brackets nested deeper than this are refused before the engine parses them (it holds at least twice as many) */
export const MAX_NESTING = 256;
/** @type {Map<string, boolean>} */
const nestingSeen = new Map();
/** Is this source nested past MAX_NESTING? Text, templates, patterns and comments do not count. @param {string} source */
export function nestedTooDeep(source) {
	let deep = nestingSeen.get(source);
	if (deep !== undefined) return deep;
	deep = nestedPast(source, MAX_NESTING);
	if (nestingSeen.size > 200) nestingSeen.clear();
	nestingSeen.set(source, deep);
	return deep;
}
/** the engine's own words for it */
export const TOO_DEEP = 'stack overflow';

// a dedicated worker has no window either, but it is a browser: the .wasm is the Vite asset there too
const isWorker = typeof (/** @type {any} */ (globalThis).WorkerGlobalScope) !== 'undefined';
const isNode = typeof window === 'undefined' && !isWorker;

/** how long a failed load is let be before the app's own calls try again (ms) */
const RETRY_MS = 3000;
/** Load the engine of `seat` (once). @param {Seat} seat @returns {Promise<any>} */
function load(seat) {
	const slot = 'key' in seat ? /** @type {ForeignSlot} */ (seat) : null;
	return (seat.loading ??= (async () => {
		const core = await import('quickjs-emscripten-core');
		const variant = (await import('@jitl/quickjs-wasmfile-release-sync')).default;
		const limit = slot ? FOREIGN_MEMORY_LIMIT : MEMORY_LIMIT;
		/** @type {Life} */
		const life = { dead: false, blamed: false, slot, took: new Map() };
		/** @type {any} */
		const options = { wasmMemory: guestMemory(limit, life) };
		// the .wasm as a Vite asset: same origin, cached with the app, no config for a self-hoster
		if (!isNode) options.wasmLocation = (await import('@jitl/quickjs-wasmfile-release-sync/wasm?url')).default;
		/** @type {any} */
		const made = await core.newQuickJSWASMModuleFromVariant(core.newVariant(variant, options));
		sources ??= await import('./guestSources.js'); // boot-diet-191: before the runtime, so a runtime always has them
		watched(made.ffi, life);
		watched((life.table = made.module), life);
		const rt = made.newRuntime();
		rt.setMemoryLimit(limit);
		rt.setMaxStackSize(STACK_LIMIT);
		rt.setInterruptHandler(() => life.dead || (deadline > 0 && performance.now() > deadline));
		lifeOf.set(rt, life);
		seat.life = life;
		return (seat.rt = rt);
	})().catch((error) => {
		loadError = String(error?.message ?? error);
		seat.loading = null;
		seat.retryAt = performance.now() + RETRY_MS;
		throw error;
	}));
}
/** the runtime of `seat`, else null and its load is started @param {Seat} seat */
function seated(seat) {
	if (seat.life?.dead) return null; // replaced when the outermost call is out
	if (!seat.rt && !seat.loading && performance.now() >= (seat.retryAt ?? 0)) load(seat).catch(() => {});
	return seat.rt;
}

/** Load the engine (once). Resolves to the runtime; rejects only on a real load failure. */
export async function loadSandbox() {
	if (depth) await null; // guest calls are synchronous: after this none is on the stack
	replaceDead();
	return home.rt ?? load(home);
}

/** resolves when no foreign slot's engine is still loading */
export const foreignSettled = () => Promise.allSettled([...slots.values()].map((s) => s.loading));
/** is a foreign slot's engine loading? */
export const foreignLoading = () => [...slots.values()].some((s) => s.loading && !s.rt);

/** boot-diet-191: {GUEST_MATH, GUEST_RIG} once the engine is loaded, else null (never starts a load) */
export function guestSources() {
	return sandboxReady() ? sources : null;
}

/** the runtime when loaded, else null (and the load is started) */
export function sandboxNow() {
	if (!depth) replaceDead();
	return seated(home);
}

/** true once the engine is loaded — never starts a load (preload checks, probes) */
export function sandboxReady() {
	return !!home.rt && !home.life?.dead;
}

/** why the engine could not load (null = it did, or has not tried) */
export function sandboxLoadError() {
	return loadError;
}

/**
 * parse guest JSON: `__proto__` keys dropped, handles revived by `revive`
 * @param {string} json @param {(v: any) => any} [revive] @param {string} [key] the handle key `revive` acts on
 */
export function fromGuestJson(json, revive, key = '__fn') {
	// the reviver is only needed when a key it acts on can be in the text (a \u escape can spell one)
	if (json.indexOf('\\u') < 0 && json.indexOf('__proto__') < 0 && (!revive || json.indexOf('"' + key + '"') < 0)) return JSON.parse(json);
	return JSON.parse(json, (key, value) => {
		if (key === '__proto__') return undefined;
		return revive ? revive(value) : value;
	});
}

/** What the guest threw, as a host Error. Only `name`, `message` and `stack` are read, and only as text: the
 * thrown value may be any shape and any depth. @param {any} vm @param {any} handle */
function hostError(vm, handle) {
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
	const e = new Error(interrupted ? 'took longer than ' + entryMs + ' ms (stopped)' : (message ?? '[object Object]'));
	e.name = interrupted ? 'Error' : (name ?? 'Error');
	if (interrupted) /** @type {any} */ (e).interrupted = true;
	if (stack) e.stack = e.name + ': ' + e.message + '\n' + stack;
	return e;
}

/** names the guest may never use to pick a host member, whatever the table holds */
const NEVER_NAMES = new Set(['constructor', '__proto__', 'prototype']);

/**
 * THE ONE LOOKUP for every member the GUEST names (an op, a kit piece, a kit call, a context member,
 * an api call): the name must be a string, not one of NEVER_NAMES, and an OWN DATA property of
 * `table` holding a function. Nothing inherited (`constructor`, `toString`, `__defineGetter__`, ...)
 * and no accessor is ever returned; `null` means refuse. Callers word their own error.
 * @param {any} table @param {any} name @returns {Function | null}
 */
export function ownFunction(table, name) {
	if (typeof name !== 'string' || NEVER_NAMES.has(name)) return null;
	if (!table || (typeof table !== 'object' && typeof table !== 'function')) return null;
	const d = Object.getOwnPropertyDescriptor(table, name);
	return d && typeof d.value === 'function' ? d.value : null;
}

/** an OWN DATA property's value (any type), else undefined: same rule as ownFunction @param {any} table @param {any} name */
export function ownValue(table, name) {
	if (typeof name !== 'string' || NEVER_NAMES.has(name)) return undefined;
	if (!table || (typeof table !== 'object' && typeof table !== 'function')) return undefined;
	const d = Object.getOwnPropertyDescriptor(table, name);
	return d && 'value' in d ? d.value : undefined;
}

/** a frozen copy of an ops table with NO prototype, own function members only @param {any} ops */
function opsTable(ops) {
	/** @type {Record<string, Function>} */
	const table = Object.create(null);
	for (const name of Object.keys(ops ?? {})) {
		const fn = ownFunction(ops, name);
		if (fn && name !== 'hfn') table[name] = fn;
	}
	return Object.freeze(table);
}

/**
 * One guest context: its own globals, the shared heap.
 * `ops` = what the guest may ask the host: `name -> (...args) => value`.
 *
 * WHAT THE GUEST CAN NAME. The guest calls `__host(op, json)` with any text it likes, so every
 * name it sends is looked up with `ownFunction` only, in tables without a prototype. A host
 * FUNCTION goes to the guest (as a `{__hfn}` handle) only when it is in this guest's allow set:
 * the stubs of the guest's own functions, what an op passed to `allow()` before returning it (the
 * `off` of a listener), and what the app itself passed as an argument when it called a guest
 * function. Any other function in a result is left out, as JSON does.
 */
/** 116: a call into a paused foreign slot (the code used too much time; the person may resume it) */
export class SandboxPaused extends Error {
	/** @param {string} name @param {string} [text] the whole message (a moderation hold) */
	constructor(name, text) {
		super(text || name + ' was ' + PAUSED_TEXT);
		this.name = 'SandboxPaused';
	}
}

/** @param {ForeignSlot} slot */
export const pausedError = (slot) => new SandboxPaused(slot.name, slot.name + ' was ' + pausedText(slot));

/** the engine was replaced under a call that did nothing wrong: nothing to report, it runs again when the new
 * engine is there */
export class SandboxReset extends Error {
	constructor() {
		super('the sandbox was restarted');
		this.name = 'SandboxReset';
	}
}

/** The engine looks for garbage in reference cycles when its own tally has grown by half, and that tally counts 8
 * bytes a block: a few large buffers in cycles would fill the memory before it looks. This makes it look: enough
 * small cycles, by syntax alone (a script may have replaced the built-ins); they go in the same look, so the next
 * one is as near. */
const SWEEP = 'for (let i = 0; i < 20000; i++) { const a = [0]; a[0] = a; }';

/** the most text one call may carry from one foreign slot's code into another engine (characters): an event or a value
 * is far below, and the receiver pays for the memory */
export const MAX_CROSSING = 1024 * 1024;
/** @param {string} text @param {ForeignSlot | null} slot the receiver's */
function checkCrossing(text, slot) {
	if (text.length > MAX_CROSSING && active.some((from) => from && from !== slot)) throw new Error('too much data for one call');
}

export class Guest {
	/** the foreign slot this context belongs to (null = made here, the main runtime) @type {any} */
	slot = null;
	/** 116 moderation: the one code text this context runs, when it runs one (a behaviour) */
	source = '';
	/** a context many pieces of code share: the text of the one the next call runs (what `blame` stops) */
	running = '';
	/**
	 * @param {any} rt @param {Record<string, any>} ops @param {string[]} preludes guest source evaluated in order
	 * @param {{shared?: boolean, given?: boolean}} [opts] `shared`: many pieces of scene code run in this ONE
	 *   context, so it is locked down after the preludes (LOCKDOWN_PRELUDE). `given`: functions inside the
	 *   arguments of the app's calls into this guest are handed over (a behaviour's event payloads).
	 */
	constructor(rt, ops, preludes, opts = {}) {
		/** @type {Life} */
		this.life = lifeOf.get(rt) ?? { dead: true, blamed: true, slot: null, took: new Map() };
		if (this.life.dead) throw new SandboxReset();
		try {
			this.vm = rt.newContext();
			this.given = !!opts.given;
			/** shared context: the table of entry points the lockdown took off the global @type {any} */
			this.vault = null;
			this.ops = opsTable(ops);
			// function handles carry a key name made for this guest: scene code cannot spell one, so a plain
			// object it builds (or passes on from another script) is never taken for a handle
			const tag = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
			this.fnKey = 'f' + tag;
			this.hfnKey = 'h' + tag;
			this.gone = false;
			/** the host functions this guest may be handed @type {WeakSet<Function>} */
			this.allowed = new WeakSet();
			/** host functions the guest holds handles to @type {Map<number, Function>} */
			this.hostFns = new Map();
			/** @type {WeakMap<Function, number>} */
			this.hostFnIds = new WeakMap();
			this.nextHostFn = 1;
			/** cached handles of the prelude's entry points @type {Map<string, any>} */
			this.entries = new Map();
			this.released = new FinalizationRegistry((/** @type {number} */ id) => {
				try {
					if (!this.disposed) this.callEntry('__release', id);
				} catch {
					// the engine ended here: replaced as after any call
				}
			});
			const vm = this.vm;
			const host = vm.newFunction('__host', (/** @type {any} */ opH, /** @type {any} */ jsonH) => {
				// a broken engine runs on until its next interrupt check: nothing it asks for is done
				if (this.life.dead) return undefined;
				const op = vm.getString(opH);
				let out;
				try {
					const args = this.decode(vm.getString(jsonH));
					const isHandle = op === 'hfn';
					const id = isHandle && Array.isArray(args) && typeof args[0] === 'number' ? args[0] : -1;
					const fn = isHandle ? this.hostFns.get(id) : ownFunction(this.ops, op);
					if (typeof fn !== 'function') throw new Error('no such host call: ' + op);
					const value = isHandle ? fn(...(Array.isArray(args[1]) ? args[1] : [])) : fn(...(Array.isArray(args) ? args : []));
					out = this.encode(value);
				} catch (error) {
					const e = /** @type {any} */ (error);
					out = JSON.stringify({ e: String(e?.message ?? e), n: String(e?.name ?? 'Error') });
				}
				return vm.newString(out);
			});
			vm.setProp(vm.global, '__host', host);
			const tagH = vm.newString(tag);
			vm.setProp(vm.global, '__tag', tagH);
			tagH.dispose();
			host.dispose();
			for (const source of opts.shared ? [sources.OPEN_PRELUDE, sources.BRIDGE_PRELUDE, ...preludes] : [sources.BRIDGE_PRELUDE, ...preludes]) this.evalScript(source, 'prelude.js');
			if (opts.shared) this.vault = this.evalScript(sources.LOCKDOWN_PRELUDE, 'prelude.js', true);
		} catch (error) {
			const of = this.life;
			if (!of.dead) throw error;
			if (of.slot && !of.hog && !of.blamed) {
				of.blamed = true;
				stop(of.slot, 1); // no call of it is on the stack for `blame` to find
			}
			throw new SandboxReset();
		}
	}

	/** no call runs here any more: thrown away, or its engine is */
	get disposed() {
		return this.gone || this.life.dead;
	}

	/**
	 * Every call into the engine goes through here: the deadline and the slot's clock around `fn`, and the check
	 * that the engine is whole after it. @template T @param {() => T} fn @returns {T}
	 */
	run(fn) {
		if (this.life.dead) throw new SandboxReset();
		if (this.gone) throw new Error('the sandbox was disposed');
		const code = this.source || this.running;
		if (strikes.size && !this.slot && codeStopped(code)) throw new SandboxPaused('', pausedText(code));
		this.enter(code, performance.now());
		try {
			const out = fn();
			if (this.life.dead) throw new SandboxReset(); // broken by a call inside this one
			return out;
		} catch (error) {
			if (!this.life.dead) throw error;
			if (this.life.blamed) throw new SandboxReset();
			blame(this.life);
			if (this.slot ? this.slot.paused : codeStopped(code)) throw this.slot ? pausedError(this.slot) : new SandboxPaused('', pausedText(code));
			throw new SandboxReset();
		} finally {
			this.exit();
		}
	}

	/**
	 * Let the guest hold `fn` (an op calls this on a function it is about to return: a listener's
	 * `off`). Returns `fn`. Only for functions the app wrote to be called by scene code.
	 * @template T @param {T} fn @returns {T}
	 */
	allow(fn) {
		if (typeof fn === 'function') this.allowed.add(fn);
		return fn;
	}

	/**
	 * host value -> the JSON the guest decodes. An ALLOWED function becomes a `{__hfn}` handle (one id
	 * per function); any other function is left out, as JSON.stringify leaves functions out.
	 * `given`: the value is the arguments of a call the APP makes into the guest (a listener's payload
	 * with its `refuse`, an entity's `is`): what the app passes there it means to hand over, so those
	 * functions are allowed as they go. The answer to a call the GUEST made is never `given`.
	 * @param {any} value @param {boolean} [given]
	 */
	encode(value, given = false) {
		return JSON.stringify({ v: value }, (_k, v) => {
			if (typeof v === 'function') {
				if (given) this.allowed.add(v);
				else if (!this.allowed.has(v)) return undefined;
				let id = this.hostFnIds.get(v);
				if (id === undefined) {
					id = this.nextHostFn++;
					this.hostFns.set(id, v);
					this.hostFnIds.set(v, id);
				}
				return { [this.hfnKey]: id };
			}
			return v;
		});
	}

	/** guest JSON -> host value (function handles become host stubs) @param {string} json */
	decode(json) {
		const key = this.fnKey;
		const parsed = fromGuestJson(
			json,
			(v) => {
				if (v && typeof v === 'object' && typeof v[key] === 'number' && Object.keys(v).length === 1) return this.stubOf(v[key]);
				return v;
			},
			key
		);
		return parsed?.v;
	}

	/** a host function that calls guest function `id` @param {number} id */
	stubOf(id) {
		const stub = (/** @type {any[]} */ ...args) => this.callEntry('__invoke', id, args);
		this.released.register(stub, id);
		this.allowed.add(stub); // it only calls back into this guest
		return stub;
	}

	/** run guest code once (a prelude, a module body) @param {string} source @param {string} file */
	evalScript(source, file, keep = false) {
		this.slotGate();
		return this.run(() => {
			const value = this.valueOf(this.vm.evalCode(source, file));
			if (keep) return value;
			value.dispose();
			return null;
		});
	}

	/**
	 * Evaluate an ES module in the guest and call `entry(namespace)` (a prelude global) on it; returns
	 * what that entry returns (JSON-decoded).
	 * @param {string} source @param {string} file @param {string} entry
	 */
	evalModule(source, file, entry) {
		const vm = this.vm;
		this.slotGate();
		if (nestedTooDeep(source)) throw new Error(TOO_DEEP);
		return this.run(() => {
			const ns = this.valueOf(vm.evalCode(source, file, { type: 'module' }));
			try {
				return this.unwrap(vm.callFunction(this.entryHandle(entry), vm.undefined, ns));
			} finally {
				ns.dispose();
			}
		});
	}

	/**
	 * build_with_code: the bytes of `table[key]` for each key, as COPIES, read off a global the prelude defined.
	 * Only a real ArrayBuffer counts; the sum is capped, so guest code cannot make the host hold more.
	 * @param {string} table @param {string[]} keys @param {number} maxBytes @returns {Uint8Array[]}
	 */
	readBuffers(table, keys, maxBytes) {
		const vm = this.vm;
		return this.run(() => {
			const from = vm.getProp(vm.global, table);
			/** @type {Uint8Array[]} */
			const out = [];
			let sum = 0;
			try {
				for (const key of keys) {
					const h = vm.getProp(from, key);
					try {
						const life = vm.getArrayBuffer(h);
						try {
							sum += life.value.byteLength;
							if (sum > maxBytes) throw new Error('the output is over ' + Math.round(maxBytes / 1048576) + ' MB');
							out.push(life.value.slice());
						} finally {
							life.dispose();
						}
					} finally {
						h.dispose();
					}
				}
			} finally {
				from.dispose();
			}
			return out;
		});
	}

	/** the value handle of an eval / call result; throws the guest's error @param {any} result */
	valueOf(result) {
		if (!result.error) return result.value;
		const error = hostError(this.vm, result.error);
		result.error.dispose();
		throw error;
	}

	/** @param {string} name */
	entryHandle(name) {
		let h = this.entries.get(name);
		if (!h) {
			h = this.vm.getProp(this.vault ?? this.vm.global, name);
			this.entries.set(name, h);
		}
		return h;
	}

	/** @param {any} result a callFunction result @returns {string | null} the returned string */
	unwrapText(result) {
		const value = this.valueOf(result);
		const text = this.vm.typeof(value) === 'string' ? this.vm.getString(value) : null;
		value.dispose();
		return text;
	}

	/** @param {any} result a callFunction result */
	unwrap(result) {
		const text = this.unwrapText(result);
		return text === null ? undefined : this.decode(text);
	}

	/**
	 * The hot path: call a prelude function with plain STRING arguments and get its string back, no
	 * JSON envelope either way (a per-frame script call spends most of its time in the guest's JSON
	 * otherwise). The caller owns both formats.
	 * @param {string} name @param {string[]} args @returns {string | null}
	 */
	callRaw(name, args) {
		// 116: a paused foreign slot runs nothing (only the bookkeeping entries that free its own handles)
		if (name !== '__release' && name !== '__forgetAll') this.slotGate();
		const vm = this.vm;
		for (const a of args) checkCrossing(a, this.slot);
		return this.run(() => {
			const handles = args.map((a) => vm.newString(a));
			try {
				return this.unwrapText(vm.callFunction(this.entryHandle(name), vm.undefined, handles));
			} finally {
				for (const h of handles) h.dispose();
			}
		});
	}

	/**
	 * Call a prelude entry point with JSON-encoded args; returns its decoded result. Throws the guest's
	 * error as a host Error (name + message kept, so a badge reads as it always did).
	 * @param {string} name @param {...any} args
	 */
	callEntry(name, ...args) {
		// 116: a paused foreign slot runs nothing (only the bookkeeping entries that free its own handles)
		if (name !== '__release' && name !== '__forgetAll') this.slotGate();
		const vm = this.vm;
		const json = this.encode(args, this.given);
		checkCrossing(json, this.slot);
		return this.run(() => {
			const arg = vm.newString(json);
			try {
				return this.unwrap(vm.callFunction(this.entryHandle(name), vm.undefined, arg));
			} finally {
				arg.dispose();
			}
		});
	}

	/** 116: a paused foreign slot runs nothing, and one frame cannot pile up entries past FRAME_HARD_MS
	 * (each entry may still run to the 250 ms deadline, so without this N calls cost N x 250 ms) */
	slotGate() {
		const slot = this.slot;
		// 116 moderation: a guest compiled for one code text (a behaviour) stops when that text is removed, whatever slot
		if (this.source && deniedCheck(this.source)) throw new SandboxPaused('', REMOVED_TEXT);
		if (!slot) return;
		if (slot.paused) throw pausedError(slot);
		// 116 moderation: nothing foreign starts while the scene's deny-list read runs; a removed kit's code stays paused
		if (denyWait) throw new SandboxPaused(slot.name, WAIT_TEXT);
		if (removed.has(slot.key)) throw new SandboxPaused(slot.name, REMOVED_TEXT);
		if (slot.open !== 0 || slot.used <= FOREIGN_FRAME_HARD_MS) return;
		// only inside a live frame: with no frame for 100 ms (a hidden tab, a slow device, no render loop) the
		// 250 ms entry deadline and the overrun pause still hold, and a host's handlers keep running
		if (performance.now() - (slot.frameAt || 0) > 100) return;
		throw new SandboxPaused(slot.name);
	}

	/** Assignments only: at the end of the stack a call here could fail half way and leave the tallies wrong.
	 * @param {string} code @param {number} now */
	enter(code, now) {
		const slot = this.slot;
		active[active.length] = slot;
		activeCode[activeCode.length] = code;
		if (slot && slot.open++ === 0) slot.started = now;
		if (depth++ === 0) deadline = now + entryMs;
	}

	exit() {
		const slot = this.slot;
		active.length--;
		activeCode.length--;
		this.running = '';
		if (--depth === 0) deadline = 0;
		if (slot && --slot.open === 0) slot.used += performance.now() - slot.started;
		if (depth) return;
		if (this.life.full && !this.disposed) this.sweep();
		replaceDead();
	}

	/** little room is left: have the engine look for garbage. What is left may all be in use: then not again for a while */
	sweep() {
		const of = this.life;
		const t = performance.now();
		if (t < (of.notBefore ?? 0)) return;
		try {
			if (!of.full?.()) return;
			this.valueOf(this.vm.evalCode(SWEEP)).dispose();
			const now = performance.now();
			// a slot that fills its memory again at once pays for the time
			if (this.slot && t - (of.sweptAt ?? 0) < 100) this.slot.used += now - t;
			of.sweptAt = now;
			if (of.full()) of.notBefore = now + 1000;
		} catch {
			// no room even for this: the engine ended
		}
	}

	dispose() {
		if (this.gone) return;
		this.gone = true;
		this.life.took.delete(this.source); // what it held is free again
		this.hostFns.clear();
		if (this.life.dead) return; // nothing is freed in a broken engine: it goes whole
		for (const h of this.entries.values()) h.dispose();
		this.entries.clear();
		this.vault?.dispose();
		try {
			this.vm.dispose();
		} catch (error) {
			// a context still holding guest objects the host never saw (a leak inside the guest) refuses
			// to free cleanly; the heap goes with the runtime
			console.log('sandbox: context dispose', String(error));
		}
	}
}

/** a new guest context, or null while the engine is still loading @param {Record<string, any>} ops @param {string[]} preludes @param {{shared?: boolean, given?: boolean}} [opts] see Guest */
export function newGuest(ops, preludes, opts) {
	const rt = sandboxNow();
	return rt ? unlessReset(() => new Guest(rt, ops, preludes, opts)) : null;
}

/** null when the engine had to be replaced meanwhile (as while it loads) @template T @param {() => T} make @returns {T | null} */
export function unlessReset(make) {
	try {
		return make();
	} catch (error) {
		if (error instanceof SandboxReset) return null;
		throw error;
	}
}

// ---- 116: code that was not made on this device (madeHere.js) ----------------------------------
// Foreign code never shares the main runtime: each foreign slot ('elsewhere', or one item's key) gets
// its OWN engine with a small memory, at most FOREIGN_RUNTIMES per page (a slot past that joins
// 'elsewhere', never the main pool). Each slot has a time budget per frame; the wall time of its
// outermost guest calls counts, host work done for those calls included. Over budget OVERRUNS_TO_PAUSE
// times within OVERRUN_WINDOW_MS = the slot is paused: its calls throw SandboxPaused until resumed.

export const FOREIGN_MEMORY_LIMIT = 32 * 1024 * 1024;
export const FOREIGN_RUNTIMES = 8;
export const FOREIGN_FRAME_MS = 8;
/** past this in one frame a foreign slot's further entries are refused until the next frame */
export const FOREIGN_FRAME_HARD_MS = 32;
/** per slot per frame, the host time spent inside kit calls (sandbox/behaviours.js: the kit's pieces and official
 * engines) that is not charged to the slot: a level selected or a stage built is the app's work, not the scene
 * code's; past it the time counts again, so a loop over an expensive kit call is still paused */
export const ENGINE_EXCUSED_FRAME_MS = 48;
export const OVERRUNS_TO_PAUSE = 3;
export const OVERRUN_WINDOW_MS = 10000;
export const ELSEWHERE = 'elsewhere';
export const PAUSED_TEXT = 'paused: it used too much time';

// 116 moderation (SR M9): the slot keys whose code the community library took down. Their code is paused until
// the person chooses Keep running (editor); a play page never offers it (noKeepRunning).
export const REMOVED = 'removed';
export const REMOVED_TEXT = 'This kit was removed from the community library';
const WAIT_TEXT = 'Waiting for the community library check';
/** @type {Set<string>} */
const removed = new Set();
let canKeep = true;
/** deny-list reads in flight: foreign code waits while any runs */
let denyWait = 0;
/** @type {(code: string) => boolean} the moderation module's isDenied, once it loads */
let deniedCheck = () => false;
/** @param {(code: string) => boolean} fn */
export function setDeniedCheck(fn) {
	deniedCheck = fn;
}
/** pause these slot keys for good on this page (until Keep running) @param {Iterable<string>} keys */
export function removeSlots(keys) {
	for (const k of keys) removed.add(String(k));
}
/** the person chose Keep running: false on a play page (nothing is lifted there) */
export function keepRemoved() {
	if (!canKeep) return false;
	removed.clear();
	return true;
}
/** a play page: removed code never runs again on it */
export function noKeepRunning() {
	canKeep = false;
}
export const keepAllowed = () => canKeep;
export const removedSlots = () => [...removed];
/** Foreign code waits (as it does while the engine loads) until `p` settles, at most `ms`. @param {Promise<any>} p */
export function holdForeign(p, ms = 4000) {
	/** @type {Promise<void>} */
	denyWait++;
	/** @type {Promise<void>} */
	const w = Promise.race([p, new Promise((r) => setTimeout(r, ms))]).then(
		() => {},
		() => {}
	);
	void w.then(() => denyWait--);
	return w;
}
export const foreignHeld = () => denyWait > 0;

/** @typedef {{key: string, rt: any, name: string, used: number, open: number, started: number, excused?: number, excusing?: boolean, overruns: number[], paused: boolean, life: Life | null, loading: Promise<any> | null, retryAt?: number, frameAt?: number, strikes?: number, tell?: boolean, stale?: boolean}} ForeignSlot
 * `strikes`: blame() (2 = paused); `tell`: say so; `stale`: its guests went with a replaced engine */
/** @type {Map<string, ForeignSlot>} */
const slots = new Map();
/** the slot of every guest call on the stack, innermost last (null = a made-here guest) @type {any[]} */
const active = [];
/** the code text each of those calls runs ('' = the app's own bookkeeping) @type {string[]} */
const activeCode = [];

/** 116: the foreign slot whose code is running right now (innermost guest call), else null. Host work
 * done inside a guest call (storage, messages) reads it to apply that code's caps.
 * @returns {{key: string, name: string} | null} */
export function runningForeign() {
	const top = active.length ? active[active.length - 1] : null;
	return top ? { key: top.key, name: top.name } : null;
}

/** @type {Set<(slot: {key: string, name: string, text: string}) => void>} */
const pausedListeners = new Set();

/** The foreign slot `key`; its engine starts to load when it has none (`rt` is null until then). Null while the
 * engine of the code made here loads. A new key past the cap shares 'elsewhere',
 * except a kit's key: that one gets null (its code does not start).
 * @param {string} key @param {string} [name] what the pause notice calls it @returns {ForeignSlot | null} */
export function foreignSlot(key, name) {
	if (!sandboxNow()) return null;
	let k = String(key || ELSEWHERE);
	if (!slots.has(k) && k !== ELSEWHERE && slots.size >= FOREIGN_RUNTIMES - (slots.has(ELSEWHERE) ? 0 : 1)) {
		// a kit's code never joins the shared slot (whose reach is the scene): past the cap it does not start
		if (kitOfSlot(k) || k === REMOVED) return null;
		k = ELSEWHERE;
	}
	let slot = slots.get(k);
	if (!slot) {
		slot = { key: k, rt: null, life: null, loading: null, name: k === ELSEWHERE ? 'Code by someone else' : String(name || k), used: 0, open: 0, started: 0, excused: 0, overruns: [], paused: false };
		slots.set(k, slot);
	}
	if (!slot.paused) seated(slot);
	return slot;
}

/** a guest context in a foreign slot's runtime (null while its engine loads)
 * @param {string} key @param {Record<string, (...args: any[]) => any>} ops @param {string[]} preludes @param {string} [name]
 * @param {{shared?: boolean, given?: boolean}} [opts] as Guest's */
export function newForeignGuest(key, ops, preludes, name, opts) {
	const slot = foreignSlot(key, name);
	if (slot?.paused && !slot.rt) throw pausedError(slot);
	if (!slot?.rt) return null;
	const g = unlessReset(() => new Guest(slot.rt, ops, preludes, opts));
	if (g) g.slot = slot;
	return g;
}

let inPlay = false;
/** the scene is in Play (the flow tick sets it once a frame): the `play` cap reads it @param {boolean} [on] */
export function foreignPlay(on) {
	if (on !== undefined) inPlay = on === true;
	return inPlay;
}

/** how many foreign runtimes this page holds (the install card refuses a kit past the cap) */
export const foreignRuntimeCount = () => slots.size;

/** Once a frame (the flow tick): close the frame's tally for every foreign slot, pause a slot that ran
 * over its budget too often. @param {number} [now] */
export function foreignFrame(now = performance.now()) {
	for (const slot of slots.values()) {
		const used = slot.used;
		slot.used = 0;
		slot.excused = 0;
		slot.frameAt = now;
		if (slot.paused || used <= FOREIGN_FRAME_MS) continue;
		slot.overruns = slot.overruns.filter((t) => now - t < OVERRUN_WINDOW_MS);
		slot.overruns.push(now);
		if (slot.overruns.length >= OVERRUNS_TO_PAUSE) {
			slot.paused = true;
			slot.overruns = [];
			tellPaused(slot);
		}
	}
}

/** @param {ForeignSlot} slot */
function tellPaused(slot) {
	for (const fn of pausedListeners) {
		try {
			fn({ key: slot.key, name: slot.name, text: pausedText(slot) });
		} catch {
			// a listener's failure is its own
		}
	}
}

/**
 * 116: run host work for the innermost foreign slot without charging it, up to ENGINE_EXCUSED_FRAME_MS a frame
 * (the slot's outermost call started later by the excused time). Outside a foreign slot: just runs.
 * @template T @param {() => T} fn @returns {T}
 */
export function excusedHostWork(fn) {
	const slot = active[active.length - 1];
	// a kit call inside a kit call of the same slot (a listener that re-entered it): the outer one excuses the time once
	if (!slot || !slot.open || slot.excusing) return fn();
	const t = performance.now();
	slot.excusing = true;
	try {
		return fn();
	} finally {
		slot.excusing = false;
		const now = performance.now();
		const give = Math.min(now - t, Math.max(0, ENGINE_EXCUSED_FRAME_MS - (slot.excused ?? 0)));
		slot.excused = (slot.excused ?? 0) + give;
		slot.started = Math.min(slot.started + give, now);
	}
}

/** resume a paused slot (the notice's Resume) @param {string} key */
export function resumeForeign(key) {
	const slot = slots.get(String(key));
	if (!slot) return false;
	slot.paused = false;
	slot.overruns = [];
	slot.used = 0;
	slot.strikes = 0;
	heavy.delete(slot);
	// what was built while it was paused could not start: build it again
	if (slot.stale) {
		slot.stale = false;
		tellReset();
	}
	return true;
}

/** @param {(slot: {key: string, name: string, text: string}) => void} fn @returns {() => void} */
export function onForeignPaused(fn) {
	pausedListeners.add(fn);
	return () => pausedListeners.delete(fn);
}

// ---- reach of a kit's code: its own placed group ----
// A slot keyed 'kit:<item>' (madeHere.foreignKeyOf: this device installed that kit) reaches only objects
// under a group tagged from that item. Foreign code in the shared slot came with the scene, the file or
// the peer that could edit the whole scene anyway, so its reach is the scene.
/** @type {((uuid: string) => any) | null} */
let sceneLookup = null;
/** the flow runtime hands its scene lookup in @param {((uuid: string) => any) | null} fn */
export function setSceneLookup(fn) {
	sceneLookup = typeof fn === 'function' ? fn : null;
}
/** the kit item of a slot key, else null @param {unknown} key */
export const kitOfSlot = (key) => (typeof key === 'string' && key.startsWith('kit:') ? key.slice(4) : null);
/** the kit item of the foreign code running now, else null */
export const runningKit = () => kitOfSlot(runningForeign()?.key);
/**
 * is object `uuid` (or a uuid-carrying object) inside a group placed from kit `item`? Unknown = no.
 * @param {string} item @param {unknown} ref
 */
export function inKitScope(item, ref) {
	const uuid = ref && typeof ref === 'object' ? /** @type {any} */ (ref).uuid : ref;
	if (!item || typeof uuid !== 'string' || !uuid || !sceneLookup) return false;
	let o = sceneLookup(uuid);
	for (let d = 0; o && d < 256; d++, o = o.parent) {
		const ud = o.userData;
		const from = ud && Object.hasOwn(ud, 'from') ? ud.from : null;
		if (from && typeof from === 'object' && from.item === item) return true;
	}
	return false;
}

/** tests and the debug facade: each slot's state */
export const foreignSlots = () => [...slots.values()].map((s) => ({ key: s.key, name: s.name, used: s.used, overruns: s.overruns.length, paused: s.paused }));
