// THE GUEST SIDE OF THE BRIDGE, as text: what engine.js evaluates in every context before anything else, and what
// it adds around a context many scripts share. It loads with the engine (guestSources.js), off the boot path.

// ---- the guest side of the bridge (evaluated first in every context) ---------------------------
// `__bridge.call(op, ...args)` asks the host; `__invoke(json)` is how the host calls a guest
// function it holds a handle to. `__host` is taken off the global so user code reaches the host
// only through the API objects the preludes build (which is the same surface, by design).
export const BRIDGE_PRELUDE = String.raw`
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
	// called through this, eval runs its text as global code: it does not see (or set) what is local to the
	// function that calls it, the loop guard's count for one
	const evalText = globalThis.eval;
	Object.defineProperty(globalThis, 'eval', { value: { eval: (text) => evalText(text) }.eval, writable: true, configurable: true });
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
export const OPEN_PRELUDE = String.raw`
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
export const LOCKDOWN_PRELUDE = String.raw`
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
