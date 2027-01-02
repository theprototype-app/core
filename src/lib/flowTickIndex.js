// The flow tick's INDEXES: which nodes and wires a per-frame pass has to look at. A tick used to walk every
// node and every wire once per family (sounds, particles, players, effects, HUD, delays...), so a graph of a
// thousand nodes paid for thirty full walks a frame to find a few dozen nodes.
//
// THE RULE: an index holds only what cannot change behind its back.
//   - WHICH nodes and wires there are, a node's TYPE and a wire's two ENDS: the runtime's arrays are replaced
//     on every graph change (a set, a peer's edit, an undo, a copy, a mute), so the array IS the version; `verify`
//     also compares types and ends once a tick, so a node or wire edited in place rebuilds the lists too.
//   - whether a TYPE is an effect depends on the module registry, which fills later: the answer is compared per
//     type on every read.
// Everything read from a node's DATA (whilePlaying, target, a script's outputs, the selected object), the muted
// objects and the Play state may change with no new array. None of that is here: the pass still asks it, per
// frame, of the candidates it gets. Lists keep the graph's own order, so effects stack on an object as before.
//
// A LEAF: imports nothing.

const SELECTOR = 'objectselector';

/**
 * @param {(list: any[], id: string) => any} nodeById the runtime's own lookup (the first node with an id wins)
 * @param {string} sceneGraph the scene graph's id (its nodes have no owner object)
 */
export function createFlowTickIndex(nodeById, sceneGraph) {
	/** @type {any[]} */ let nodes = [];
	/** @type {any[]} */ let edges = [];
	/** what the lists were built from: each node's type, each wire's ends @type {any[]} */ let types = [];
	/** @type {any[]} */ let sources = [];
	/** @type {any[]} */ let targets = [];
	/** @type {Map<string, any[]>} */ let byType = new Map();
	/** @type {Map<string, any[]>} */ let nodeLists = new Map();
	/** @type {Map<string, any[]>} */ let edgeLists = new Map();
	/** @type {Set<string> | null} */ let wired = null;
	/** @type {{ is: boolean[], edges: any[], nodes: any[] } | null} */ let effects = null;
	/** every wire by the node it leaves @type {Map<string, any[]> | null} */ let out = null;
	/** start node -> the Object Selectors past it, asked for so far @type {Map<string, any[]>} */ let reached = new Map();
	let builds = 0;

	function build() {
		builds++;
		types = nodes.map((n) => n?.type);
		sources = edges.map((e) => e?.source);
		targets = edges.map((e) => e?.target);
		byType = new Map();
		nodes.forEach((n, i) => {
			const list = byType.get(types[i]);
			if (list) list.push(n);
			else byType.set(types[i], [n]);
		});
		nodeLists = new Map();
		edgeLists = new Map();
		wired = null;
		effects = null;
		out = null;
		reached = new Map();
	}

	const typeAt = (/** @type {string} */ id) => nodeById(nodes, id)?.type;

	/** the nodes wired into an Object Selector (such a node never falls back to its graph's owner) */
	const wiredToSelector = () => (wired ??= new Set(edges.filter((e) => typeAt(e.target) === SELECTOR).map((e) => e.source)));

	const index = {
		/** Point the index at the runtime's arrays; a new array starts it afresh. @param {any[]} n @param {any[]} e */
		at(n, e) {
			if (n !== nodes || e !== edges || n.length !== types.length || e.length !== sources.length) {
				nodes = n;
				edges = e;
				build();
			}
			return index;
		},
		/** Once a tick: a type or a wire's end changed on the object itself starts the lists afresh too. */
		verify() {
			for (let i = 0; i < types.length; i++) if (nodes[i]?.type !== types[i]) return build();
			for (let i = 0; i < sources.length; i++) if (edges[i]?.source !== sources[i] || edges[i]?.target !== targets[i]) return build();
		},
		/** every node of one type, in graph order @param {string} type @returns {any[]} */
		ofType: (type) => byType.get(type) ?? NONE,
		/** every node whose type passes `test`, in graph order. `test` reads the TYPE alone and never changes its
		 * mind: the list is kept under `key`. @param {string} key @param {(type: any) => boolean} test @returns {any[]} */
		where(key, test) {
			let list = nodeLists.get(key);
			if (!list) {
				const pass = new Set([...byType.keys()].filter(test));
				nodeLists.set(key, (list = nodes.filter((_, i) => pass.has(types[i]))));
			}
			return list;
		},
		/** every wire that leaves a node of such a type, in graph order (`where`'s rules)
		 * @param {string} key @param {(type: any) => boolean} test @returns {any[]} */
		wiresFrom(key, test) {
			let list = edgeLists.get(key);
			if (!list) {
				const pass = new Set([...byType.keys()].filter(test));
				edgeLists.set(key, (list = edges.filter((e) => {
					const source = nodeById(nodes, e.source);
					return !!source && pass.has(source.type);
				})));
			}
			return list;
		},
		/** the types in the graph @returns {string[]} */
		types: () => [...byType.keys()],
		wiredToSelector,
		/** the wires that leave one node, in graph order @param {string} id @returns {any[]} */
		wiresOut(id) {
			if (!out) {
				out = new Map();
				for (const e of edges) {
					if (!e) continue;
					const list = out.get(e.source);
					if (list) list.push(e);
					else out.set(e.source, [e]);
				}
			}
			return out.get(id) ?? NONE;
		},
		/**
		 * The Object Selectors a node reaches: along its wires, through every node on the way (On Click -> Particles ->
		 * Object Selector). A selector ends the walk. Walked once per start node and graph; WHICH object a selector
		 * names is its data, so the caller asks the selector each time. @param {string} startId @returns {any[]}
		 */
		selectorsPast(startId) {
			let list = reached.get(startId);
			if (list) return list;
			list = [];
			const seen = new Set([startId]);
			const stack = [startId];
			while (stack.length) {
				for (const edge of index.wiresOut(/** @type {string} */ (stack.pop()))) {
					if (seen.has(edge.target)) continue;
					seen.add(edge.target);
					const target = nodeById(nodes, edge.target);
					if (target?.type === SELECTOR) list.push(target);
					else stack.push(edge.target);
				}
			}
			reached.set(startId, list);
			return list;
		},
		/**
		 * Where an effect can come from: `edges` = the wires from a node of an effect type into an Object Selector,
		 * `nodes` = the nodes of an effect type that may act with no such wire (a type that can name its own target,
		 * or a node of an object's graph). `isEffect` is asked again for every type on every call.
		 * @param {(type: any) => boolean} isEffect @param {(type: any) => boolean} namesTarget
		 * @returns {{ edges: any[], nodes: any[] }}
		 */
		effects(isEffect, namesTarget) {
			let same = !!effects;
			let i = 0;
			for (const type of byType.keys()) {
				if (!same) break;
				if (/** @type {any} */ (effects).is[i++] !== isEffect(type)) same = false;
			}
			if (!same) {
				const all = [...byType.keys()];
				const is = all.map(isEffect);
				const pass = new Set(all.filter((_, k) => is[k]));
				const own = wiredToSelector();
				effects = {
					is,
					edges: edges.filter((e) => {
						const source = nodeById(nodes, e.source);
						return !!source && pass.has(source.type) && typeAt(e.target) === SELECTOR;
					}),
					nodes: nodes.filter((n) => pass.has(n.type) && (namesTarget(n.type) || (n.__graph && n.__graph !== sceneGraph && !own.has(n.id))))
				};
			}
			return /** @type {any} */ (effects);
		},
		/** how often the lists were built (the units) */
		builds: () => builds
	};
	return index;
}

/** @type {any[]} */
const NONE = [];
