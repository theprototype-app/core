// In-page section "graphs" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionGraphs(c) {
	const { d, humanText, named, s } = c;
	if (d.graphs) {
		const grid = (i) => ({ x: 40 + (i % 4) * 220, y: 40 + Math.floor(i / 4) * 140 });
		// a node's object reference may be a def-local NAME: `uuid` on effect/anim
		// nodes, `selected` on an Object Selector (B8 — the selector is how every
		// trigger and action names its target), `camera` on the camera nodes (28-G),
		// `hash: '$music'` on a Sound node — and, 24-A A3, ANY own string field a
		// later node type may add: every string that names a def-local object becomes
		// its uuid, string ARRAYS too (a future multi-target node), EXCEPT the human-
		// text keys in HUMAN_TEXT_KEYS. `uuid`/`selected`/`camera`/`hash` fall out
		// as ordinary cases, so the four earlier rules produce exactly what they did.
		const remapData = (data) => {
			const out = { ...(data ?? {}) };
			for (const key of Object.keys(out)) {
				if (humanText.has(key)) continue;
				const v = out[key];
				if (typeof v === 'string') {
					if (named[v]) out[key] = named[v];
				} else if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) {
					out[key] = v.map((x) => (named[x] ? named[x] : x));
				}
			}
			return out;
		};
		const resolved = {};
		for (const [key, doc] of Object.entries(d.graphs)) {
			// a graph key may be 'scene' or a def-local OBJECT NAME
			const graphId = key === 'scene' ? s.SCENE_GRAPH : named[key] ?? key;
			resolved[graphId] = {
				nodes: (doc.nodes ?? []).map((n, i) => ({
					...n,
					position: n.position ?? grid(i),
					data: remapData(n.data)
				})),
				edges: doc.edges ?? []
			};
		}
		// TEMP-01: LIBRARY NODES. An L() node holds a library id, its params and its input values;
		// the module is imported HERE through the app's own import (the palette's and the agent
		// tool's path: libraryItem + planImport), so the file embeds the text once in `nodeLibrary`
		// and every instance pins its hash. A wrong id, param or input throws: nothing is guessed.
		const libState = s.nodeLibrary;
		const cn = libState ? await libState.ensureCodeNodes() : null;
		if (!cn) throw new Error(d.slug + ': the node library did not load (debugStores: nodeLibrary)');
		if (!d.keepScene) libState.setNodeLibrary({}); // nothing of the scene authored before this one
		const lib = { placed: 0, converted: 0 };
		for (const doc of Object.values(resolved)) {
			doc.nodes = doc.nodes.map((n) => {
				if (n.type !== 'script' || typeof n.data?.use !== 'string' || !n.data.use) return n;
				const at = d.slug + ': node ' + n.id + ' (' + n.data.use + '): ';
				if (n.data.hash) throw new Error(at + 'a def names the library id only; the pin is made when the scene is authored');
				const item = cn.libraryItem(n.data.use);
				if (!item) throw new Error(at + 'there is no such library node');
				const plan = cn.planImport(item, libState.getNodeLibrary());
				if (!plan.ok) throw new Error(at + plan.error);
				libState.addToNodeLibrary(plan.entry);
				const data = { ...plan.data, params: {}, values: {}, label: n.data.label || plan.data.label };
				for (const [k, v] of Object.entries(n.data.params ?? {})) {
					if (!Object.hasOwn(item.params, k)) throw new Error(at + 'no param "' + k + '" (params: ' + (Object.keys(item.params).join(', ') || 'none') + ')');
					data.params[k] = v;
				}
				for (const [k, v] of Object.entries(n.data.values ?? {})) {
					const socket = item.inputs.find((x) => x.id === k) ?? item.inputs.find((x) => x.name === k);
					if (!socket) throw new Error(at + 'no input "' + k + '" (inputs: ' + (item.inputs.map((x) => x.id).join(', ') || 'none') + ')');
					data.values[socket.id] = v;
				}
				if (n.data.sockets) {
					// the live sockets, in the module's own order
					for (const [side, all] of [['in', item.inputs], ['out', item.outputs]]) {
						const want = n.data.sockets[side];
						if (want === undefined) continue;
						const ids = all.map((x) => x.id);
						const bad = (Array.isArray(want) ? want : [null]).filter((k) => !ids.includes(k));
						if (bad.length) throw new Error(at + 'sockets.' + side + ': ' + bad.join(', ') + ' is not one of ' + ids.join(', '));
						data.sockets[side] = ids.filter((k) => want.includes(k));
					}
				}
				lib.placed++;
				return { ...n, data };
			});
			// a wire into or out of an instance names a LIVE socket id
			const byId = new Map(doc.nodes.map((n) => [n.id, n]));
			for (const e of doc.edges) {
				for (const [end, handle, side] of [[e.target, e.targetHandle, 'in'], [e.source, e.sourceHandle, 'out']]) {
					const n = byId.get(end);
					if (!handle || !n || n.type !== 'script' || !n.data?.use) continue;
					if (!n.data.sockets[side].includes(handle)) throw new Error(d.slug + ': wire ' + e.id + ': ' + n.data.use + ' has no live ' + (side === 'in' ? 'input' : 'output') + ' "' + handle + '" (' + n.data.sockets[side].join(', ') + ')');
				}
			}
		}
		// a def that still holds one of the six old value types (a module-owned def.json, a def
		// not moved to L() yet): the app's convert step (CONV-01) makes the same instances a
		// load would, so no authored file carries an old value node
		for (const doc of Object.values(resolved)) lib.converted += doc.nodes.filter((n) => cn.STD_TYPES.includes(n.type)).length;
		if (lib.converted) {
			const done = cn.convertPayload({ graphs: resolved, nodeLibrary: libState.getNodeLibrary() });
			libState.addToNodeLibrary(done.nodeLibrary);
			for (const k of Object.keys(resolved)) resolved[k] = done.graphs?.[k] ?? resolved[k];
		}
		s.restoreGraphs(resolved);
		// what was restored must RUN: every instance and own code node resolves (verifyEmbed's
		// rules, as the runtime applies them) and no old value node is left
		for (const [graphId, doc] of Object.entries(resolved)) {
			for (const n of doc.nodes) {
				if (cn.STD_TYPES.includes(n.type)) throw new Error(d.slug + ': node ' + n.id + ' is still an old "' + n.type + '" node (graph ' + graphId + ')');
				if (n.type !== 'script' || !(n.data?.use || /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*export\s+default\s+node\s*\(/.test(n.data?.code ?? ''))) continue;
				const r = cn.resolveCodeNode(n.data);
				if (!r?.ok) throw new Error(d.slug + ': node ' + n.id + ' does not run: ' + (r?.reason || 'not resolved'));
			}
		}
		if (lib.placed || lib.converted) {
			const used = new Set(Object.values(resolved).flatMap((doc) => doc.nodes.map((n) => n.data?.use).filter(Boolean)));
			console.log('[library] ' + d.slug + ': ' + JSON.stringify({ placed: lib.placed, converted: lib.converted, modules: [...used].sort() }));
		}
		// 36 (U10): a group's routed sockets are derived from the wires crossing it — the
		// app computes them now, with the editor's own rule, so opening the game rewrites nothing
		await new Promise((r) => setTimeout(r, 300)); // the behaviours load (their sockets type the groups)
		s.groupReconcile?.reconcileGroupSockets?.();
	}
	if (d.hud && s.hudDocs) s.hudDocs.hudDocsRestore(d.hud, false);
	if (d.shaders && s.shaderGraph) {
		// B8: shader documents are keyed 'scene' | objectUuid — remap def-local
		// object NAMES to the uuids this build just minted, same as the graphs
		const remappedShaders = {};
		for (const [key, doc] of Object.entries(d.shaders))
			remappedShaders[named[key] ?? key] = doc;
		s.shaderGraph.shaderGraphsRestore(remappedShaders, false);
	}
	// let every write settle (the debounced compiles and the reconciles)
	await new Promise((r) => setTimeout(r, d.graphs || d.shaders ? 900 : 100));

	// 36 F11: tidy Main on the cards as the editor draws them (sizes and handle bounds are
	// only known once rendered), then close the editor so the file's workspace is clean
	if (d.graphs && d.graphTidy) {
		// the G1 links a load would add (a Code link per module, an Object flow link per
		// object graph) are added HERE, so the tidy lays them out and the file carries them
		/** @type {any} */ let now;
		s.flowGraphs.subscribe((/** @type {any} */ v) => (now = v))();
		const linked = s.mainGraph.ensureMainGraph(now, { modules: s.moduleRequirements?.moduleRequirements?.() ?? d.modules ?? [], sceneKey: s.SCENE_GRAPH });
		if (linked.added.length) s.restoreGraphs(linked.graphs);
		s.activeGraphId.set(s.SCENE_GRAPH);
		s.flowGraphClose.set(false);
		s.bottomDock.activateDock('flow');
		const t0 = Date.now();
		while (!window.__flowTidy && Date.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 100));
		if (!window.__flowTidy) throw new Error(d.slug + ': graphTidy needs the node editor (debugStores) — it never mounted');
		await new Promise((r) => setTimeout(r, 1500)); // every card measured
		const before = window.__flowTidy.lint();
		const result = window.__flowTidy.tidy(d.graphTidy === 'layout' ? 'layout' : 'repair');
		await new Promise((r) => setTimeout(r, 600));
		const after = window.__flowTidy.lint();
		console.log('[graphTidy] ' + d.slug + ' (' + d.graphTidy + '): ' + JSON.stringify({ moved: result?.moved ?? 0, before: [before.overlaps.length, before.wireHits.length], after: [after.overlaps.length, after.wireHits.length] }));
		if (!after.ok) throw new Error(d.slug + ': graphTidy left ' + after.overlaps.length + ' overlaps and ' + after.wireHits.length + ' wires through cards');
		s.flowGraphClose.set(true);
		await new Promise((r) => setTimeout(r, 300));
	}

	// belt and braces: let the render loop compose world matrices too
	await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
};
