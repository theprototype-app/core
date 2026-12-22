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
// A BROKEN ENGINE IS REPLACED. The engine's own stack check cannot see every kind of recursion (its parser and
// its JSON use the browser's stack), and an exception that leaves the engine unwinds it without cleanup: its
// state is unknown after that, for every context. So ANY throw out of an engine function marks that engine dead
// (`watched`): what still runs in it is interrupted, no guest of it is called again, and a new one is loaded
// (`replaceEngine`). The callers see what they see while the engine loads the first time: scripts compile again
// on demand, HUD and panel guests are built on the next call, behaviours reload (onSandboxReset). The code that
// did it is stopped (`blame`), so it cannot do it again. The size limits below (`nestedTooDeep`, the guest's
// `text`) only keep ordinary mistakes from getting that far.

/** the most a single outermost guest entry may run (ms) before it is interrupted */
export const ENTRY_DEADLINE_MS = 250;
/** the guest heap limit (bytes) — shared by every context */
const MEMORY_LIMIT = 256 * 1024 * 1024;
// the engine's own stack check must fire BEFORE the browser's: it measures the engine's stack, the browser
// limits its own, and a browser overflow (RangeError "Maximum call stack size exceeded") unwinds through the
// engine without cleanup and leaves the whole runtime undefined for every later call. Measured (V8): at
// 192 KB plain recursion stops cleanly at ~1000 frames, at 256 KB the browser's limit wins. 128 KB keeps
// a margin (~680 plain frames, ~280 through a built-in); scene code gets a catchable "stack overflow".
const STACK_LIMIT = 128 * 1024;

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
/** one engine's life: `dead` once an exception left it, `blamed` once the code that did it is known
 * @typedef {{dead: boolean, blamed: boolean}} Life */
/** the life of `engine` @type {Life | null} */
let life = null;
/** which life a runtime belongs to @type {WeakMap<any, Life>} */
const lifeOf = new WeakMap();
let depth = 0;
let deadline = 0;

/** mark `of` dead when a call into the engine throws: guest errors come back as values, so a throw is the
 * host's own (a stack overflow, a trap). Only a flag is set here, the stack may be nearly used up.
 * @param {any} table @param {Life} of */
function watched(table, of) {
	for (const name of Object.keys(table)) {
		const fn = table[name];
		if (typeof fn !== 'function' || !/^(QTS_|_malloc$|_free$)/.test(name)) continue;
		table[name] = (/** @type {any[]} */ ...args) => {
			try {
				return fn(...args);
			} catch (error) {
				of.dead = true;
				throw error;
			}
		};
	}
}

/** @param {number} memory bytes */
function newRuntime(memory) {
	const mine = /** @type {Life} */ (life);
	const rt = engine.newRuntime();
	rt.setMemoryLimit(memory);
	rt.setMaxStackSize(STACK_LIMIT);
	rt.setInterruptHandler(() => mine.dead || (deadline > 0 && performance.now() > deadline));
	lifeOf.set(rt, mine);
	return rt;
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

/** let go of a dead engine and load a new one */
function replaceEngine() {
	if (!life?.dead) return;
	engine = runtime = life = loading = null;
	loadSandbox().catch(() => {}); // sandboxNow tries again on the next call
	for (const slot of slots.values()) {
		slot.stale = true;
		if (slot.tell) tellPaused(slot);
		slot.tell = false;
	}
	tellReset();
}

/** code texts stopped for breaking the engine (2 and up), until the code changes @type {Map<string, number>} */
const strikes = new Map();
/** @param {string} code */
export const codeStopped = (code) => (strikes.get(code) ?? 0) > 1;

/** Stop the code that broke the engine: the innermost entry on the stack. The entries around it get half of
 * that, since the one that used up the stack may be calling another's code again and again.
 * @param {Life} of */
function blame(of) {
	if (of.blamed) return;
	let n = 2;
	for (let i = active.length - 1; i >= 0; i--) {
		const slot = active[i];
		const code = activeCode[i];
		if (slot) {
			slot.strikes = (slot.strikes ?? 0) + n;
			if (slot.strikes > 1 && !slot.paused) slot.paused = slot.tell = true;
		} else if (code) {
			if (strikes.size > 500) strikes.delete(/** @type {string} */ (strikes.keys().next().value));
			strikes.set(code, (strikes.get(code) ?? 0) + n);
		} else continue;
		n = 1;
	}
	of.blamed = true;
}

/** brackets nested deeper than this are refused before the engine parses them (it holds at least twice as many) */
export const MAX_NESTING = 256;
/** @type {Map<string, boolean>} */
const nestingSeen = new Map();
/** Is this source nested past MAX_NESTING? Text in quotes and comments does not count. @param {string} source */
export function nestedTooDeep(source) {
	let deep = nestingSeen.get(source);
	if (deep !== undefined) return deep;
	deep = false;
	for (let i = 0, n = 0; i < source.length && !deep; i++) {
		const c = source[i];
		if (c === '(' || c === '[' || c === '{') deep = ++n > MAX_NESTING;
		else if (c === ')' || c === ']' || c === '}') n = Math.max(0, n - 1);
		else if (c === '"' || c === "'") {
			while (++i < source.length && source[i] !== c && source[i] !== '\n') if (source[i] === '\\') i++;
		} else if (c === '/' && (source[i + 1] === '/' || source[i + 1] === '*')) {
			const end = source[i + 1] === '/' ? source.indexOf('\n', i) : source.indexOf('*/', i + 2);
			i = end < 0 ? source.length : end;
		}
	}
	if (nestingSeen.size > 200) nestingSeen.clear();
	nestingSeen.set(source, deep);
	return deep;
}
/** the engine's own words for it */
export const TOO_DEEP = 'stack overflow';

const isNode = typeof window === 'undefined';

/** Load the engine (once). Resolves to the runtime; rejects only on a real load failure. */
export function loadSandbox() {
	replaceEngine();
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
		const made = await core.newQuickJSWASMModuleFromVariant(variant);
		sources ??= await import('./guestSources.js'); // boot-diet-191: before runtime, so a runtime always has them
		life = { dead: false, blamed: false };
		watched(/** @type {any} */ (made).ffi, life);
		watched(/** @type {any} */ (made).module, life);
		engine = made;
		runtime = newRuntime(MEMORY_LIMIT);
		return runtime;
	})().catch((error) => {
		loadError = String(error?.message ?? error);
		loading = null;
		throw error;
	});
	return loading;
}

/** boot-diet-191: {GUEST_MATH, GUEST_RIG} once the engine is loaded, else null (never starts a load) */
export function guestSources() {
	return sandboxReady() ? sources : null;
}

/** the runtime when loaded, else null (and the load is started) */
export function sandboxNow() {
	if (life?.dead) {
		if (depth > 0) return null; // replaced when the outermost call is out
		replaceEngine();
	}
	if (runtime) return runtime;
	if (!loading) loadSandbox().catch(() => {});
	return null;
}

/** true once the engine is loaded — never starts a load (preload checks, probes) */
export function sandboxReady() {
	return !!runtime && !life?.dead;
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
	const e = new Error(interrupted ? 'took longer than ' + ENTRY_DEADLINE_MS + ' ms (stopped)' : (message ?? '[object Object]'));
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

/** the engine was replaced under a call that did nothing wrong: nothing to report, it runs again when the new
 * engine is there */
export class SandboxReset extends Error {
	constructor() {
		super('the sandbox was restarted');
		this.name = 'SandboxReset';
	}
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
		this.life = lifeOf.get(rt) ?? { dead: true, blamed: true };
		if (this.life.dead) throw new SandboxReset();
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
			if (!this.disposed) this.callEntry('__release', id);
		});
		const vm = this.vm;
		const host = vm.newFunction('__host', (/** @type {any} */ opH, /** @type {any} */ jsonH) => {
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
		for (const source of opts.shared ? [OPEN_PRELUDE, BRIDGE_PRELUDE, ...preludes] : [BRIDGE_PRELUDE, ...preludes]) this.evalScript(source, 'prelude.js');
		if (opts.shared) this.vault = this.evalScript(LOCKDOWN_PRELUDE, 'prelude.js', true);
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
		if (strikes.size && !this.slot && codeStopped(code)) throw new SandboxPaused('', PAUSED_TEXT);
		this.enter(code);
		try {
			const out = fn();
			if (this.life.dead) throw new SandboxReset(); // broken by a call inside this one
			return out;
		} catch (error) {
			if (!this.life.dead) throw error;
			if (this.life.blamed) throw new SandboxReset();
			blame(this.life);
			if (this.slot ? this.slot.paused : codeStopped(code)) throw new SandboxPaused(this.slot?.name ?? '', this.slot ? '' : PAUSED_TEXT);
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

	/** @param {string} code */
	enter(code) {
		const slot = this.slot;
		active.push(slot);
		activeCode.push(code);
		if (slot && slot.open++ === 0) slot.started = performance.now();
		if (depth++ === 0) deadline = performance.now() + ENTRY_DEADLINE_MS;
	}

	exit() {
		const slot = this.slot;
		active.pop();
		activeCode.pop();
		this.running = '';
		if (slot && --slot.open === 0) slot.used += performance.now() - slot.started;
		if (--depth === 0) {
			deadline = 0;
			if (life?.dead) replaceEngine();
		}
	}

	dispose() {
		if (this.gone) return;
		this.gone = true;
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
		if (error instanceof SandboxReset || life?.dead) return null;
		throw error;
	}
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

/** @typedef {{key: string, rt: any, name: string, used: number, open: number, started: number, excused?: number, excusing?: boolean, overruns: number[], paused: boolean, frameAt?: number, strikes?: number, tell?: boolean, stale?: boolean}} ForeignSlot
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
		slot = { key: k, rt: newRuntime(FOREIGN_MEMORY_LIMIT), name: k === ELSEWHERE ? 'Code by someone else' : String(name || k), used: 0, open: 0, started: 0, excused: 0, overruns: [], paused: false };
		slots.set(k, slot);
	} else if (lifeOf.get(slot.rt) !== life) slot.rt = newRuntime(FOREIGN_MEMORY_LIMIT);
	return slot;
}

/** a guest context in a foreign slot's runtime (null while the engine loads)
 * @param {string} key @param {Record<string, (...args: any[]) => any>} ops @param {string[]} preludes @param {string} [name]
 * @param {{shared?: boolean, given?: boolean}} [opts] as Guest's */
export function newForeignGuest(key, ops, preludes, name, opts) {
	const slot = foreignSlot(key, name);
	if (!slot) return null;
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
			fn({ key: slot.key, name: slot.name });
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
	// what was built while it was paused could not start: build it again
	if (slot.stale) {
		slot.stale = false;
		tellReset();
	}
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
	const T = globalThis.__tag;
	delete globalThis.__tag;
	const FN = 'f' + T, HFN = 'h' + T, HFN_TEXT = '"' + HFN + '"';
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
	// JSON whose depth is bounded. Depth needs objects: the first FREE of them are only counted, after that
	// path holds the objects around the one being written ('this' is the innermost, a level above FREE at most
	// starts it), so nothing deeper than twice FREE is written and a small value pays one count per object.
	const FREE = 500;
	const stringify = JSON.stringify;
	const bounded = (value, fnOut) => {
		let count = 0;
		let path = null;
		let n = 0;
		return stringify({ v: value }, function (k, v) {
			if (typeof v === 'object') {
				if (count < FREE) count++;
				else if (v !== null) {
					path ??= [];
					while (n > 0 && path[n - 1] !== this) n--;
					if (n >= FREE) throw new InternalError('stack overflow');
					path[n++] = v;
				}
			} else if (typeof v === 'function') return fnOut ? { [FN]: register(v) } : undefined;
			return v;
		});
	};
	const encode = (value) => bounded(value, true);
	const hostFn = (id) => (...a) => call('hfn', id, a);
	const revive = (k, v) =>
		v && typeof v === 'object' && typeof v[HFN] === 'number' && Object.keys(v).length === 1 ? hostFn(v[HFN]) : v;
	// a reviver costs as much as the parse in this engine: only when a handle is in the text
	const parse = (json) => (json.indexOf(HFN_TEXT) < 0 ? JSON.parse(json) : JSON.parse(json, revive));
	const decode = (json) => parse(json).v;
	const ERRORS = { TypeError, RangeError, ReferenceError, SyntaxError };
	function call(op, ...args) {
		const out = parse(H(op, encode(args)));
		if (out && typeof out.e === 'string') throw new (ERRORS[out.n] || Error)(out.e);
		return out.v;
	}
	Object.defineProperty(globalThis, '__bridge', { value: Object.freeze({ call, encode, text: (value) => bounded(value, false), decode, register, fn: (id) => {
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

// ---- a SHARED context: OPEN_PRELUDE first, LOCKDOWN_PRELUDE last (new Guest(..., { shared: true })) ----
// The scripts guest runs every Script node and library node in ONE context. Without this, one piece
// of code could change a built-in (`Array.prototype.map`, `Math.max`, `JSON.parse`), a prelude object
// (`THREE.Vector3.prototype.add`) or a global, or call the app's own entry points, and so change what
// every other node computes. After the preludes have run, the lockdown leaves a context where:
//   · THE APP'S ENTRY POINTS HAVE NO NAME. Every global whose name starts with two underscores (the
//     bridge, the preludes' hand-overs to each other, the functions the host calls) is taken off the
//     global object; the functions go into a table only the host holds (`guest.vault`). The preludes
//     keep what they need in their closures. Scene code cannot name any of them.
//   · EVERYTHING REACHABLE IS FROZEN: from the global object by properties, prototypes and accessors
//     (the built-ins, the prelude's objects and classes), the intrinsics only syntax reaches (the
//     generator / async function prototypes, the iterator and iterator-helper prototypes), and what a
//     prelude hands scene code without a global naming it (`__lockdownExtra`: the view and bone
//     prototypes, the axis constants, the helper functions).
//   · THE GLOBAL OBJECT IS FROZEN TOO: no new global, no changed global, no other prototype. A global
//     is a getter with no setter where the language allows it (all but NaN, Infinity, undefined).
//     WHY NOT JUST "not writable, not configurable": this engine lets Object.defineProperty put a new
//     VALUE on such a DATA property of the GLOBAL object (measured: even NaN; an ordinary object
//     refuses, as the language says, and so does a getter on the global). So the define functions
//     refuse the global's remaining data names themselves, and `Proxy` refuses the global object as a
//     target (a Proxy would carry the define past the check). sandboxOwnNames.test.js holds every
//     spelling.
//   · THE OVERRIDE MISTAKE. With a frozen prototype, `err.name = 'Mine'` or `obj.toString = f` on an
//     ordinary object would fail (the inherited property is read-only). So every plain property of
//     every prototype becomes an accessor: reading gives the same value, assigning on an object that
//     inherits it makes an own property on THAT object, as it always did.
// Code that only uses built-ins sees no difference; code that patched them, or kept something on
// `globalThis`, gets a TypeError (scripts are compiled strict). What a script wants to keep goes in
// `data` or on its object, as documented.
// NOT covered: two scripts on the same object share that object's view (its own fields persist, by
// design), and they share the context's memory and time budget.

/** first prelude of a shared context: what the preludes define on the global stays removable until the lockdown */
const OPEN_PRELUDE = String.raw`
(function () {
	'use strict';
	const real = Object.defineProperty;
	const G = globalThis;
	real(G, '__lockdownExtra', { value: { define: real, protos: [], roots: [] }, configurable: true });
	Object.defineProperty = function defineProperty(o, k, d) {
		return real(o, k, o === G && d !== null && typeof d === 'object' ? { ...d, configurable: true } : d);
	};
})();
`;

/** last prelude of a shared context; its value is the table of entry points (see above) */
const LOCKDOWN_PRELUDE = String.raw`
(function () {
	'use strict';
	const G = globalThis;
	const extra = G.__lockdownExtra;
	const define0 = extra.define;
	Object.defineProperty = define0;
	const { getOwnPropertyDescriptor, getPrototypeOf, freeze, create } = Object;
	const defineAll0 = Object.defineProperties;
	const reflectDefine0 = Reflect.defineProperty;
	const ownKeys = Reflect.ownKeys;
	const Proxy0 = Proxy;
	const isObj = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';

	const seen = new Set();
	const protos = new Set();
	const queue = [];
	const push = (v) => {
		if (isObj(v) && v !== G && !seen.has(v)) {
			seen.add(v);
			queue.push(v);
		}
	};
	const pushProto = (v) => {
		if (isObj(v) && v !== G) {
			protos.add(v);
			push(v);
		}
	};

	// the app's own names leave the global; their functions go to the host's table
	const vault = create(null);
	for (const k of ownKeys(G)) {
		if (typeof k !== 'string' || k.slice(0, 2) !== '__') continue;
		const d = getOwnPropertyDescriptor(G, k);
		if (typeof d.value === 'function') vault[k] = d.value;
		if (k !== '__lockdownExtra') push(d.value);
		delete G[k];
	}
	freeze(vault);

	// the global's names that stay DATA properties (filled at the end); the define functions refuse them
	const pinned = new Set();
	const keyOf = (k) => (typeof k === 'symbol' ? k : String(k));
	const refuse = (k) => {
		throw new TypeError('a global of the app cannot be redefined in scene code (' + String(k) + ')');
	};
	const method = (holder, name, fn) => define0(holder, name, { value: fn, writable: true, enumerable: false, configurable: true });
	method(Object, 'defineProperty', function defineProperty(o, k, d) {
		const key = keyOf(k);
		if (o === G && pinned.has(key)) refuse(key);
		return define0(o, key, d);
	});
	method(Object, 'defineProperties', function defineProperties(o, props) {
		if (o !== G || !isObj(props)) return defineAll0(o, props);
		// read the list ONCE, then check and define from the copy
		const copy = create(null);
		for (const key of ownKeys(props)) {
			const d = getOwnPropertyDescriptor(props, key);
			if (d && d.enumerable) copy[key] = props[key];
		}
		for (const key of ownKeys(copy)) if (pinned.has(key)) refuse(key);
		return defineAll0(o, copy);
	});
	method(Reflect, 'defineProperty', function defineProperty(o, k, d) {
		const key = keyOf(k);
		if (o === G && pinned.has(key)) refuse(key);
		return reflectDefine0(o, key, d);
	});
	const noProxy = () => {
		throw new TypeError('the global object cannot be the target of a Proxy in scene code');
	};
	const ProxyHere = function Proxy(target, handler) {
		if (new.target === undefined) throw new TypeError('Proxy needs new');
		if (target === G) noProxy();
		return new Proxy0(target, handler);
	};
	define0(ProxyHere, 'prototype', { value: undefined, writable: false });
	method(ProxyHere, 'revocable', function revocable(target, handler) {
		if (target === G) noProxy();
		return Proxy0.revocable(target, handler);
	});
	method(G, 'Proxy', ProxyHere);

	// roots: what the global names, what the preludes hand over unnamed, the intrinsics only syntax reaches
	for (const k of ownKeys(G)) {
		const d = getOwnPropertyDescriptor(G, k);
		if ('value' in d) push(d.value);
		else (push(d.get), push(d.set));
	}
	pushProto(getPrototypeOf(G));
	for (const v of extra.roots) push(v);
	for (const v of extra.protos) pushProto(v);
	const hidden = [
		() => function* () {},
		() => async function () {},
		() => async function* () {},
		() => [][Symbol.iterator](),
		() => new Map()[Symbol.iterator](),
		() => new Set()[Symbol.iterator](),
		() => ''[Symbol.iterator](),
		() => ''.matchAll(/x/g),
		() => /x/,
		() => [].values().map((x) => x),
		() => Iterator.from({ next: () => ({ done: true }) }),
		() => Iterator.concat()
	];
	for (const make of hidden) {
		try {
			pushProto(getPrototypeOf(make()));
		} catch (e) {}
	}
	while (queue.length) {
		const o = queue.pop();
		pushProto(getPrototypeOf(o));
		for (const k of ownKeys(o)) {
			const d = getOwnPropertyDescriptor(o, k);
			if (!d) continue;
			if ('value' in d) {
				if (k === 'prototype' && typeof o === 'function') pushProto(d.value);
				else push(d.value);
			} else (push(d.get), push(d.set));
		}
	}
	// the override mistake, before the freeze
	for (const p of protos) {
		for (const k of ownKeys(p)) {
			const d = getOwnPropertyDescriptor(p, k);
			if (!d || !('value' in d) || !d.configurable) continue;
			const value = d.value;
			// (method shorthand: these functions get no prototype object of their own)
			const acc = {
				get() {
					return value;
				},
				set(v) {
					if (this === p) throw new TypeError('built-in objects cannot be changed in scene code (' + String(k) + ')');
					if (!isObj(this)) return;
					define0(this, k, { value: v, writable: true, enumerable: true, configurable: true });
				}
			};
			define0(p, k, { get: freeze(acc.get), set: freeze(acc.set), enumerable: d.enumerable, configurable: false });
		}
	}
	for (const o of seen) {
		try {
			freeze(o);
		} catch (e) {} // an object that cannot be frozen whole (a typed array with elements) keeps its data
	}
	// the global object: every binding a getter with no setter where it can be, then frozen whole
	for (const k of ownKeys(G)) {
		const d = getOwnPropertyDescriptor(G, k);
		if (d.configurable) {
			if ('value' in d) {
				const value = d.value;
				define0(G, k, { get: freeze(() => value), set: undefined, enumerable: d.enumerable, configurable: false });
			} else define0(G, k, { configurable: false });
		} else if ('value' in d) pinned.add(k);
	}
	freeze(G);
	return vault;
})();
`;
