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
//   · a FUNCTION crossing either way becomes a handle — `{__fn: id}` for a guest function the host
//     may call back (a kit listener, an `after` closure), `{__hfn: id}` for a host function the guest
//     may call (the `off` a listener returns). A host stub of a guest function releases its id when
//     the stub is garbage-collected;
//   · every JSON the guest hands back is parsed with `__proto__` keys DROPPED — guest output is
//     untrusted data and is applied to host objects only through allowlists.
//
// LIVENESS. A deadline per outermost entry (the runtime's interrupt handler) stops a guest that runs
// away however it does it — a loop the loop guard cannot see, a deep recursion, a huge string — and
// the runtime has a memory and a stack limit. The thrown error says what happened.

/** the most a single outermost guest entry may run (ms) before it is interrupted */
export const ENTRY_DEADLINE_MS = 250;
/** the guest heap limit (bytes) — shared by every context */
const MEMORY_LIMIT = 256 * 1024 * 1024;
const STACK_LIMIT = 1024 * 1024;

/** @type {any} */
let engine = null;
/** boot-diet-191: the guest sources (guestSources.js), loaded with the engine and set BEFORE `runtime` @type {any} */
let sources = null;
/** @type {Promise<any> | null} */
let loading = null;
/** @type {string | null} */
let loadError = null;

/** the runtime every context lives in (one heap, one interrupt handler) @type {any} */
let runtime = null;
let depth = 0;
let deadline = 0;

const isNode = typeof window === 'undefined';

/** Load the engine (once). Resolves to the runtime; rejects only on a real load failure. */
export function loadSandbox() {
	if (runtime) return Promise.resolve(runtime);
	loading ??= (async () => {
		const core = await import('quickjs-emscripten-core');
		const variantModule = await import('@jitl/quickjs-wasmfile-release-sync');
		let variant = variantModule.default;
		if (!isNode) {
			// the .wasm as a Vite asset: same origin, cached with the app, no config for a self-hoster
			const wasm = await import('@jitl/quickjs-wasmfile-release-sync/wasm?url');
			variant = core.newVariant(variant, { wasmLocation: wasm.default });
		}
		engine = await core.newQuickJSWASMModuleFromVariant(variant);
		const rt = engine.newRuntime();
		rt.setMemoryLimit(MEMORY_LIMIT);
		rt.setMaxStackSize(STACK_LIMIT);
		rt.setInterruptHandler(() => deadline > 0 && performance.now() > deadline);
		sources ??= await import('./guestSources.js'); // boot-diet-191: before runtime, so a runtime always has them
		runtime = rt;
		return rt;
	})().catch((error) => {
		loadError = String(error?.message ?? error);
		loading = null;
		throw error;
	});
	return loading;
}

/** boot-diet-191: {GUEST_MATH, GUEST_RIG} once the engine is loaded, else null (never starts a load) */
export function guestSources() {
	return runtime ? sources : null;
}

/** the runtime when loaded, else null (and the load is started) */
export function sandboxNow() {
	if (runtime) return runtime;
	if (!loading) loadSandbox().catch(() => {});
	return null;
}

/** true once the engine is loaded — never starts a load (preload checks, probes) */
export function sandboxReady() {
	return !!runtime;
}

/** why the engine could not load (null = it did, or has not tried) */
export function sandboxLoadError() {
	return loadError;
}

/** parse guest JSON: `__proto__` keys dropped, handles revived by `revive` @param {string} json @param {(v: any) => any} [revive] */
export function fromGuestJson(json, revive) {
	// the reviver is only needed when a key it acts on can be in the text (a \u escape can spell one)
	if (json.indexOf('\\u') < 0 && json.indexOf('__proto__') < 0 && (!revive || json.indexOf('"__fn"') < 0)) return JSON.parse(json);
	return JSON.parse(json, (key, value) => {
		if (key === '__proto__') return undefined;
		return revive ? revive(value) : value;
	});
}

/** @param {any} error the dumped guest error */
function hostError(error) {
	if (error && typeof error === 'object') {
		const interrupted = error.name === 'InternalError' && /interrupted/.test(String(error.message));
		const e = new Error(interrupted ? 'took longer than ' + ENTRY_DEADLINE_MS + ' ms (stopped)' : String(error.message ?? error));
		e.name = interrupted ? 'Error' : String(error.name ?? 'Error');
		if (interrupted) /** @type {any} */ (e).interrupted = true;
		if (error.stack) e.stack = e.name + ': ' + e.message + '\n' + String(error.stack);
		return e;
	}
	return new Error(String(error));
}

/**
 * One guest context: its own globals, the shared heap.
 * `ops` = what the guest may ask the host: `name -> (...args) => value`.
 */
/** 116: a call into a paused foreign slot (the code used too much time; the person may resume it) */
export class SandboxPaused extends Error {
	/** @param {string} name @param {string} [text] the whole message (a moderation hold) */
	constructor(name, text) {
		super(text || name + ' was ' + PAUSED_TEXT);
		this.name = 'SandboxPaused';
	}
}

export class Guest {
	/** the foreign slot this context belongs to (null = made here, the main runtime) @type {any} */
	slot = null;
	/** 116 moderation: the one code text this context runs, when it runs one (a behaviour) */
	source = '';
	/** @param {any} rt @param {Record<string, (...args: any[]) => any>} ops @param {string[]} preludes guest source evaluated in order */
	constructor(rt, ops, preludes) {
		this.vm = rt.newContext();
		this.ops = ops;
		this.disposed = false;
		/** host functions the guest holds handles to @type {Map<number, Function>} */
		this.hostFns = new Map();
		this.nextHostFn = 1;
		/** cached handles of the prelude's entry points @type {Map<string, any>} */
		this.entries = new Map();
		this.released = new FinalizationRegistry((/** @type {number} */ id) => {
			if (!this.disposed) this.callEntry('__release', id);
		});
		const vm = this.vm;
		const host = vm.newFunction('__host', (/** @type {any} */ opH, /** @type {any} */ jsonH) => {
			const op = vm.getString(opH);
			let out;
			try {
				const args = this.decode(vm.getString(jsonH));
				const fn = op === 'hfn' ? this.hostFns.get(args?.[0]) : this.ops[op];
				if (typeof fn !== 'function') throw new Error('no such host call: ' + op);
				const value = op === 'hfn' ? fn(...(Array.isArray(args[1]) ? args[1] : [])) : fn(...(Array.isArray(args) ? args : []));
				out = this.encode(value);
			} catch (error) {
				const e = /** @type {any} */ (error);
				out = JSON.stringify({ e: String(e?.message ?? e), n: String(e?.name ?? 'Error') });
			}
			return vm.newString(out);
		});
		vm.setProp(vm.global, '__host', host);
		host.dispose();
		for (const source of [BRIDGE_PRELUDE, ...preludes]) this.evalScript(source, 'prelude.js');
	}

	/** host value -> the JSON the guest decodes (functions become `{__hfn}` handles) @param {any} value */
	encode(value) {
		return JSON.stringify({ v: value }, (_k, v) => {
			if (typeof v === 'function') {
				const id = this.nextHostFn++;
				this.hostFns.set(id, v);
				return { __hfn: id };
			}
			return v;
		});
	}

	/** guest JSON -> host value (`{__fn}` handles become host stubs) @param {string} json */
	decode(json) {
		const parsed = fromGuestJson(json, (v) => {
			if (v && typeof v === 'object' && typeof v.__fn === 'number' && Object.keys(v).length === 1) return this.stubOf(v.__fn);
			return v;
		});
		return parsed?.v;
	}

	/** a host function that calls guest function `id` @param {number} id */
	stubOf(id) {
		const stub = (/** @type {any[]} */ ...args) => this.callEntry('__invoke', id, args);
		this.released.register(stub, id);
		return stub;
	}

	/** run guest code once (a prelude, a module body) @param {string} source @param {string} file */
	evalScript(source, file) {
		this.slotGate();
		this.enter();
		try {
			const result = this.vm.evalCode(source, file);
			if (result.error) {
				const dumped = this.vm.dump(result.error);
				result.error.dispose();
				throw hostError(dumped);
			}
			result.value.dispose();
		} finally {
			this.exit();
		}
	}

	/**
	 * Evaluate an ES module in the guest and call `entry(namespace)` (a prelude global) on it; returns
	 * what that entry returns (JSON-decoded).
	 * @param {string} source @param {string} file @param {string} entry
	 */
	evalModule(source, file, entry) {
		const vm = this.vm;
		this.slotGate();
		this.enter();
		try {
			const result = vm.evalCode(source, file, { type: 'module' });
			if (result.error) {
				const dumped = vm.dump(result.error);
				result.error.dispose();
				throw hostError(dumped);
			}
			const ns = result.value;
			try {
				const fn = this.entryHandle(entry);
				const out = vm.callFunction(fn, vm.undefined, ns);
				return this.unwrap(out);
			} finally {
				ns.dispose();
			}
		} finally {
			this.exit();
		}
	}

	/** @param {string} name */
	entryHandle(name) {
		let h = this.entries.get(name);
		if (!h) {
			h = this.vm.getProp(this.vm.global, name);
			this.entries.set(name, h);
		}
		return h;
	}

	/** @param {any} result a callFunction result @returns {string | null} the returned string */
	unwrapText(result) {
		if (result.error) {
			const dumped = this.vm.dump(result.error);
			result.error.dispose();
			throw hostError(dumped);
		}
		const type = this.vm.typeof(result.value);
		const text = type === 'string' ? this.vm.getString(result.value) : null;
		result.value.dispose();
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
		if (this.disposed) throw new Error('the sandbox was disposed');
		// 116: a paused foreign slot runs nothing (only the bookkeeping entries that free its own handles)
		if (name !== '__release' && name !== '__forgetAll') this.slotGate();
		const vm = this.vm;
		const fn = this.entryHandle(name);
		const handles = args.map((a) => vm.newString(a));
		this.enter();
		try {
			return this.unwrapText(vm.callFunction(fn, vm.undefined, handles));
		} finally {
			for (const h of handles) h.dispose();
			this.exit();
		}
	}

	/**
	 * Call a prelude entry point with JSON-encoded args; returns its decoded result. Throws the guest's
	 * error as a host Error (name + message kept, so a badge reads as it always did).
	 * @param {string} name @param {...any} args
	 */
	callEntry(name, ...args) {
		if (this.disposed) throw new Error('the sandbox was disposed');
		// 116: a paused foreign slot runs nothing (only the bookkeeping entries that free its own handles)
		if (name !== '__release' && name !== '__forgetAll') this.slotGate();
		const vm = this.vm;
		const fn = this.entryHandle(name);
		const arg = vm.newString(this.encode(args));
		this.enter();
		try {
			return this.unwrap(vm.callFunction(fn, vm.undefined, arg));
		} finally {
			arg.dispose();
			this.exit();
		}
	}

	/** 116: a paused foreign slot runs nothing, and one frame cannot pile up entries past FRAME_HARD_MS
	 * (each entry may still run to the 250 ms deadline, so without this N calls cost N x 250 ms) */
	slotGate() {
		const slot = this.slot;
		// 116 moderation: a guest compiled for one code text (a behaviour) stops when that text is removed, whatever slot
		if (this.source && deniedCheck(this.source)) throw new SandboxPaused('', REMOVED_TEXT);
		if (!slot) return;
		if (slot.paused) throw new SandboxPaused(slot.name);
		// 116 moderation: nothing foreign starts while the scene's deny-list read runs; a removed kit's code stays paused
		if (denyWait) throw new SandboxPaused(slot.name, WAIT_TEXT);
		if (removed.has(slot.key)) throw new SandboxPaused(slot.name, REMOVED_TEXT);
		if (slot.open !== 0 || slot.used <= FOREIGN_FRAME_HARD_MS) return;
		// only inside a live frame: with no frame for 100 ms (a hidden tab, a slow device, no render loop) the
		// 250 ms entry deadline and the overrun pause still hold, and a host's handlers keep running
		if (performance.now() - (slot.frameAt || 0) > 100) return;
		throw new SandboxPaused(slot.name);
	}

	enter() {
		const slot = this.slot;
		active.push(slot);
		if (slot && slot.open++ === 0) slot.started = performance.now();
		if (depth++ === 0) deadline = performance.now() + ENTRY_DEADLINE_MS;
	}

	exit() {
		const slot = this.slot;
		active.pop();
		if (slot && --slot.open === 0) slot.used += performance.now() - slot.started;
		if (--depth === 0) deadline = 0;
	}

	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		for (const h of this.entries.values()) h.dispose();
		this.entries.clear();
		this.hostFns.clear();
		try {
			this.vm.dispose();
		} catch (error) {
			// a context still holding guest objects the host never saw (a leak inside the guest) refuses
			// to free cleanly; the heap goes with the runtime
			console.log('sandbox: context dispose', String(error));
		}
	}
}

/** a new guest context, or null while the engine is still loading @param {Record<string, (...args: any[]) => any>} ops @param {string[]} preludes */
export function newGuest(ops, preludes) {
	const rt = sandboxNow();
	return rt ? new Guest(rt, ops, preludes) : null;
}

// ---- 116: code that was not made on this device (madeHere.js) ----------------------------------
// Foreign code never shares the main runtime: each foreign slot ('elsewhere', or one item's key) gets
// its OWN runtime with a small heap, at most FOREIGN_RUNTIMES per page (a slot past that joins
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

/** @typedef {{key: string, rt: any, name: string, used: number, open: number, started: number, excused?: number, excusing?: boolean, overruns: number[], paused: boolean, frameAt?: number}} ForeignSlot */
/** @type {Map<string, ForeignSlot>} */
const slots = new Map();
/** the slot of every guest call on the stack, innermost last (null = a made-here guest) @type {any[]} */
const active = [];

/** 116: the foreign slot whose code is running right now (innermost guest call), else null. Host work
 * done inside a guest call (storage, messages) reads it to apply that code's caps.
 * @returns {{key: string, name: string} | null} */
export function runningForeign() {
	const top = active.length ? active[active.length - 1] : null;
	return top ? { key: top.key, name: top.name } : null;
}

/** @type {Set<(slot: {key: string, name: string}) => void>} */
const pausedListeners = new Set();

/** The runtime for foreign slot `key` (null while the engine loads). A new key past the cap shares 'elsewhere',
 * except a kit's key: that one gets null (its code does not start).
 * @param {string} key @param {string} [name] what the pause notice calls it @returns {ForeignSlot | null} */
export function foreignSlot(key, name) {
	if (!sandboxNow() || !engine) return null;
	let k = String(key || ELSEWHERE);
	if (!slots.has(k) && k !== ELSEWHERE && slots.size >= FOREIGN_RUNTIMES - (slots.has(ELSEWHERE) ? 0 : 1)) {
		// a kit's code never joins the shared slot (whose reach is the scene): past the cap it does not start
		if (kitOfSlot(k) || k === REMOVED) return null;
		k = ELSEWHERE;
	}
	let slot = slots.get(k);
	if (!slot) {
		const rt = engine.newRuntime();
		rt.setMemoryLimit(FOREIGN_MEMORY_LIMIT);
		rt.setMaxStackSize(STACK_LIMIT);
		rt.setInterruptHandler(() => deadline > 0 && performance.now() > deadline);
		slot = { key: k, rt, name: k === ELSEWHERE ? 'Code by someone else' : String(name || k), used: 0, open: 0, started: 0, excused: 0, overruns: [], paused: false };
		slots.set(k, slot);
	}
	return slot;
}

/** a guest context in a foreign slot's runtime (null while the engine loads)
 * @param {string} key @param {Record<string, (...args: any[]) => any>} ops @param {string[]} preludes @param {string} [name] */
export function newForeignGuest(key, ops, preludes, name) {
	const slot = foreignSlot(key, name);
	if (!slot) return null;
	const g = new Guest(slot.rt, ops, preludes);
	g.slot = slot;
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
			for (const fn of pausedListeners) {
				try {
					fn({ key: slot.key, name: slot.name });
				} catch {
					// a listener's failure is its own
				}
			}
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
	return true;
}

/** @param {(slot: {key: string, name: string}) => void} fn @returns {() => void} */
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

// ---- the guest side of the bridge (evaluated first in every context) ---------------------------
// `__bridge.call(op, ...args)` asks the host; `__invoke(json)` is how the host calls a guest
// function it holds a handle to. `__host` is taken off the global so user code reaches the host
// only through the API objects the preludes build (which is the same surface, by design).
const BRIDGE_PRELUDE = String.raw`
(function () {
	'use strict';
	const H = globalThis.__host;
	delete globalThis.__host;
	// LIB-01 (c): the guest holds NO source that differs per peer. Math.random, Date and performance are
	// taken out of the realm before any scene code (or any other prelude) is evaluated; nothing in the
	// guest keeps the originals, so no spelling (Math['random'], an alias, a constructor walk) reaches
	// them. What stands in their place throws, and says what to use. The lint is advice; THIS is the guard.
	const gone = (name, use) => function () {
		throw new Error(name + ' is not available in scene code (every peer would get a different value). Use ' + use);
	};
	const pin = (target, key, value) => Object.defineProperty(target, key, { value, writable: false, configurable: false, enumerable: false });
	pin(Math, 'random', gone('Math.random', 'random()'));
	const noDate = gone('Date', 'time (the shared clock)');
	for (const k of ['now', 'parse', 'UTC']) pin(noDate, k, gone('Date.' + k, 'time (the shared clock)'));
	pin(globalThis, 'Date', Object.freeze(noDate));
	pin(globalThis, 'performance', Object.freeze({ now: gone('performance.now', 'time (the shared clock)') }));
	const fns = new Map();
	let nextFn = 1;
	const register = (f) => {
		const id = nextFn++;
		fns.set(id, f);
		return id;
	};
	const encode = (value) =>
		JSON.stringify({ v: value }, (k, v) => (typeof v === 'function' ? { __fn: register(v) } : v));
	const hostFn = (id) => (...a) => call('hfn', id, a);
	const revive = (k, v) =>
		v && typeof v === 'object' && typeof v.__hfn === 'number' && Object.keys(v).length === 1 ? hostFn(v.__hfn) : v;
	// a reviver costs as much as the parse in this engine: only when a handle is in the text
	const parse = (json) => (json.indexOf('"__hfn"') < 0 ? JSON.parse(json) : JSON.parse(json, revive));
	const decode = (json) => parse(json).v;
	const ERRORS = { TypeError, RangeError, ReferenceError, SyntaxError };
	function call(op, ...args) {
		const out = parse(H(op, encode(args)));
		if (out && typeof out.e === 'string') throw new (ERRORS[out.n] || Error)(out.e);
		return out.v;
	}
	Object.defineProperty(globalThis, '__bridge', { value: Object.freeze({ call, encode, decode, register, fn: (id) => {
		const f = fns.get(id);
		if (typeof f !== 'function') throw new Error('this function is gone');
		return f;
	} }) });
	Object.defineProperty(globalThis, '__invoke', {
		value: (json) => {
			const [id, args] = decode(json);
			const f = fns.get(id);
			if (typeof f !== 'function') throw new Error('this function is gone');
			return encode(f(...(Array.isArray(args) ? args : [])));
		}
	});
	Object.defineProperty(globalThis, '__release', {
		value: (json) => {
			fns.delete(decode(json)[0]);
			return encode(true);
		}
	});
})();
`;
