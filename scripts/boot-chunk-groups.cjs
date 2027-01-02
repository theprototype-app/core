// @ts-nocheck -- a build-time helper over rolldown's module graph; svelte-check has no node types here
// fix-export-files — FEWER CHUNK FILES WITHOUT CHANGING WHAT ANY PAGE RUNS.
//
// THE PROBLEM: rolldown splits shared code by "which entries reach this module", and this app has
// ~230 lazy entries (every `import()`), so a build was ~840 JS chunk files, ~570 of them fetched by
// the editor's boot alone. An exported game copies the build (export-manifest.json), and itch.io
// refuses a zip of more than 1,000 files (src/lib/export/exportValidate.js ITCH_LIMITS) — 1.74.0's
// build listed 1,056, so every export failed its own check.
//
// THE RULE — only boot code is regrouped, and only by WHEN it runs:
//   a page     = the kit start entry + app.js + the root layout node + ONE page node (editor, play,
//                kit, error) — what a prerendered page imports before it runs;
//   B(m)       = the pages whose STATIC import closure holds module m (it runs at that page's boot);
//   signature  = B(m) plus, for every other page, the lazy entries (import() targets) whose static
//                closure holds m — the moments m is fetched and run there;
//   m groups   iff B(m) is not empty and every static dependency of m groups too (a fixpoint).
// Modules with one signature load at the same moments on every page, so grouping them by signature
// changes nothing a page fetches or runs (checked per page against the old split: identical boot
// module sets, identical lazy loads in the editor). The fixpoint makes a group import only groups
// that load at the same moments or earlier, so the group graph has no cycles; rolldown is told to
// capture the groups in that order (see bootChunkGroups), or its dependency recursion drags shared
// code into whichever importer's group it builds first.
// Then SMALL groups merge (mergeSmallGroups) within one set of boot pages, under a cost rule and the
// closure rule — the only place a page can fetch more than before, and only lazily, never on the
// editor or the play entry: /play is PROTECTED (a merge must leave its lazy triggers identical),
// because a player must fetch no editor surface (e2e play-entry §2 — a first version merged the
// runtime primes addObjects/waterActions/hdriPrefs/catalog with editor modules and it went red).
// mac-export-file-diet: then a SECOND pass merges the small groups that the first pass kept apart only
// for /play lazy loads NO PLAYER CAN START (playerTrig: the walk that stops at editor surfaces), and only
// where every other lazy load, on every page, fetches exactly what it did (the growth cap, 0). The pages
// a person uses fetch the same code at the same moments; the editor boot is the same module set in fewer
// files. Measured on v1.88.0: 172 -> 133 groups, the build 900 -> 852 files (play boot 33 chunks, as before).
// 193-budget-diet: the merge threshold went 16 KB -> 256 KB (TP_BOOT_CHUNKS_MERGE's default). Same rules, bigger groups:
// on the 1.93 union the export 896 -> 869 files, play boot 33 -> 26 chunks and -4.0 KB gz, editor boot 174 -> 152 chunks
// and -16.8 KB gz (fewer chunk wrappers and imports, and gzip finds more to share). Checked with a TP_SOURCEMAP=1 build:
// the editor, play and kit pages boot the same module sets as at 16 KB. The cost is lazy and off the player's path:
// editor surfaces /play can reach but no player starts (pass 2) and the kit page's lazy chunks fetch bigger files.
// Never grouped: SvelteKit's own runtime + generated files (kit keeps its own chunk group and finds
// its runtime chunk by its own rules), and so nothing that imports them. Lazy-only code (B empty)
// keeps rolldown's default split.
// KNOWN AND LEFT: rolldown's graph lists static imports of code it later tree-shakes (an unused
// @threlte/extras component imports RGBELoader -> HDRLoader), so a few modules that are also
// import() targets count as boot code and ride a boot chunk (measured on 1.74: HDRLoader, Pass and
// two three-mesh-bvh files — pure class definitions, a few KB). The same graph lists every re-export
// of a barrel (`@xyflow/svelte`), so a lazy entry importing ONE of them (a module's node card takes
// Handle) shares a signature with the whole barrel: on /play, ButtonTriggerNode's first load fetches
// xyflow's canvas components too (+47 modules, ~53 KB raw) — measured, rare (the node card is not
// fetched in a played scene), and a cost in bytes only; grouping can never break an import.
//
//   bootChunkGroups() -> rolldown `codeSplitting.groups[]` entries (vite.config.ts)
//   classifyBootModules(graph, {mergeBelow, relax}) -> {names: Map<id, group>, order, sigs} (unit-tested)
//   TP_BOOT_CHUNKS=0 (vite.config.ts) builds the old split for an A/B; TP_BOOT_CHUNKS_MERGE=<bytes>
//   sets the merge threshold (0 = exact signatures only); TP_BOOT_CHUNKS_RELAX=0 keeps /play's exact
//   rule (every trigger, a player's or not); TP_BOOT_CHUNKS_DUMP=<file> writes the
//   classification (+ the module graph with TP_BOOT_CHUNKS_GRAPH=1) for a post-build check.

/** 64-vector: barrel members the app never renders, whose static imports must not count as boot. Rolldown's
 * graph still lists them (see KNOWN AND LEFT); when a LAZY module uses the same dependency, the dependency
 * survives tree-shaking and the grouping put it on the boot path. Measured: @threlte/extras' unused <Svg>
 * imports SVGLoader, and once the vector importer used SVGLoader the boot grew 8.4 KB gzip on BOTH pages.
 * Skipping an edge only ever changes which chunk a module rides, never whether an import resolves.
 * @type {RegExp} */
const UNRENDERED_BARREL_MEMBER = /[\\/]@threlte[\\/]extras[\\/]dist[\\/]components[\\/]Svg[\\/]/;
/** the play entry's page component — its page is protected from merges */
const PROTECTED_ROUTE = /[\\/]routes[\\/]play[\\/]\+page\.svelte$/;
/**
 * mac-export-file-diet — THE EDITOR BOOT MODULES A PLAYER LEGITIMATELY FETCHES on the protected page, by path: the
 * modules behind e2e play-entry's RUNTIME_PRIMES chunk names (addObjects, waterActions, vrSleeve, vrSleeveMath,
 * catalog, hdriPrefs, and the loading screen's count, loadGate + loadProgress). Every OTHER module that boots on another page but not on this one is an editor (or kit)
 * surface: /play fetching it is already play-entry's red, so a lazy load that only code past such a module can
 * start is not a player's (playerTrig in classifyBootModules). One list for both (PLAYER_PRIME_MODULES below, which
 * play-entry imports): a prime missing would only make the rule stricter for nothing (the walk stops at it), and a
 * real player fetch missing from it is play-entry's red.
 */
const PLAYER_PRIME_MODULES = Object.freeze(['addObjects', 'water/waterActions', 'vrSleeve', 'vrSleeveMath', 'hdri/catalog', 'hdri/hdriPrefs', 'play/loadGate', 'play/loadProgress']);
/** export-primes-check: the ONE list. PLAYER_PRIMES (paths) and e2e play-entry's RUNTIME_PRIMES (chunk names, via
 * runtimePrimesPattern) are both built from PLAYER_PRIME_MODULES; tests/unit/bootChunkGroups.test.js is red when
 * play-entry stops deriving its list from here or either pattern names anything else. A new editor module a player
 * fetches on /play goes in this list only. @param {string} s */
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PLAYER_PRIMES = new RegExp(`[\\\\/]src[\\\\/]lib[\\\\/](?:${PLAYER_PRIME_MODULES.map((m) => m.split('/').map(reEscape).join('[\\\\/]')).join('|')})\\.js$`);
/** the chunk names a built /play fetches for the primes: rolldown names a module's chunk after its file's basename */
const PLAYER_PRIME_CHUNKS = Object.freeze(PLAYER_PRIME_MODULES.map((m) => m.slice(m.lastIndexOf('/') + 1)));
/** e2e play-entry's RUNTIME_PRIMES: a whole chunk name, one of PLAYER_PRIME_CHUNKS @returns {RegExp} */
function runtimePrimesPattern() {
	return new RegExp(`^(?:${[...PLAYER_PRIME_CHUNKS, AFTER_BOOT_CHUNK].map(reEscape).join('|')})$`);
}
/** pass 2's growth cap: how much more module source (a fraction of what it fetched after pass 1) a lazy load a
 * user can start may fetch. 0 = not a byte: measured on v1.88.0, 0.2 buys 3 more groups and lets the kit page's
 * units / rowFit loads grow 23 % gz, so the number stays 0 */
const GROWTH_CAP = 0;
/** vr-bootkeep-shrink — THE LAZY LOADS EVERY PLAYER MAKES RIGHT AFTER BOOT on the protected page: every `import()`
 * of the module SDK's primed refs (src/lib/sdk/refs.js runs them all in its module body, on every page that boots
 * it: the VR controls, addObjects, waterActions, physics, flowRuntime, ...), and the VR panels Scene mounts as soon as
 * the VR controls publish themselves (`$vrControlsModule`). Code their static closures hold is fetched by every
 * player anyway, so pass 2 may merge two groups that such a load fetches (primedMerge). A conditional import() added
 * to refs.js would be counted too: keep that file's imports unconditional, or move a conditional one out of it.
 * TP_BOOT_CHUNKS_VR=0 builds without the rule.
 * artable-play-entry (1.96): since vr-primes-out (#973) refs.js primes no VR controls, so the VRPanels clause is inert
 * and the VR controls' editor-boot share is one group of its own (PLAY_LATER below). */
const AFTER_BOOT = Object.freeze({
	priming: /[\\/]src[\\/]lib[\\/]sdk[\\/]refs\.js$/,
	mounted: /[\\/]src[\\/]components[\\/]play[\\/]VRPanels\.svelte$/,
	/** ...counted only while the priming module primes this one */
	mountedBy: /[\\/]src[\\/]lib[\\/]vrControls\.js$/
});
/** the group primedMerge builds is named this, not after its largest module: /play fetches it with the VR controls
 * prime, so e2e play-entry allows it beside the runtime primes (runtimePrimesPattern). A second such group gets a
 * hashed name, which play-entry reports. */
const AFTER_BOOT_CHUNK = 'vrBootShare';
/** diet-2110 — EDITOR BOOT CODE A PLAYER FETCHES LATER, IN ONE FILE. The VR controls, an agent's panel message, the prefab
 * library and the onboarding cards each lazily load a few of these on /play, every one a different few, so by signature
 * they are ~22 groups of a few KB. vrBootKeep.js used to keep them all on /play's boot instead (~30 KB gz that
 * every player paid before the first picture). Now they, and what they need that /play does not boot, are ONE group: the
 * editor boots it as before, and a player fetches it with the first load that needs any of it. That load is bigger than
 * its own few KB, but never more than the start was. What a load of every start needs must NOT be here (it would
 * bring the whole file to the start): src/lib/vr/vrBootKeep.js holds those, and boot-frame.cjs counts what really came. Paths under src/lib. `later: null` (TP_BOOT_CHUNKS_LATER=0) builds without the rule. */
const PLAY_LATER = Object.freeze(['placeDrag', 'meshCommit', 'terrainPaint', 'scatterEditCore', 'arTableCore', 'ai/sttCapture', 'scatterSources', 'perfWatchStore', 'vr/worldStores', 'vr/peopleRing', 'vr/menuRegistry', 'vr/buildRings', 'tours/builtin', 'tours/controllerArt',
	// no page boots these small VR leaves; the VR controls and panels load them, each on its own a build file
	'vr/vrGrip', 'vr/vrPalette', 'vr/vrWindowPoses', 'vr/state', 'vr/setGrab', 'vr/dollhouseMath', 'vr/seatMath', 'vr/handInput',
	// boot-room-3: the editor's half of src/lib/editorDoor.js (window code, tool registry, AI provider lists), and what it needs
	'panelToggles', 'chat/chatWindow', 'tools/toolLinks']);
const PLAY_LATER_RE = new RegExp(`[\\\\/]src[\\\\/]lib[\\\\/](?:${PLAY_LATER.map((m) => m.split('/').map(reEscape).join('[\\\\/]')).join('|')})\\.js$`);
/** the debug hook table: a test page installs it (`debugStores`), a player's page never loads it */
const DEBUG_ONLY = /[\\/]src[\\/]lib[\\/]debugHooks\.js$/;

const NODE_RE = /[\\/]\.svelte-kit[\\/]generated[\\/](?:build[\\/])?client-optimized[\\/]nodes[\\/](\d+)\.js$/;

/** SvelteKit's runtime and generated files: kit finds its runtime chunk by its own rules (and keeps a
 * chunk group of its own), so these are never grouped AND a module importing one is not grouped
 * either — rolldown's group pulls a member's dependencies in with it @param {string} id */
function kitOwned(id) {
	return /[\\/]@sveltejs[\\/]kit[\\/]|[\\/]\.svelte-kit[\\/]|^\0?<?sveltekit|__sveltekit/.test(id);
}

/**
 * The pure half. `graph` = { modules: Map<id, {imports, dynamicImports: string[], isEntry: boolean, size?: number}> }.
 * Pages are the kit node entries numbered >= 1 (0 is the root layout, part of every page); a
 * page's roots are every non-node entry + node 0 + its own node.
 * @returns {{names: Map<string, string>, order: string[], sigs?: Map<string, string>}} names = module ->
 *   group; order = the groups, dependencies first; sigs = module -> exact signature (before merging)
 */
/**
 * 102-boot-diet-2: PHANTOM static edges — an import rolldown's module graph lists but the bundle tree-shakes away,
 * whose target is ALSO an import() target the app uses. Counted, the target reads as boot code and rides a boot group
 * chunk (the KNOWN AND LEFT note above). @threlte/extras' barrel re-exports `useKtx2`, which statically imports
 * KTX2Loader (+ zstddec, ~21 KB gz); src never calls useKtx2, and gltfLoader.js imports KTX2Loader on demand, so
 * both boots carried it for nothing. Ignoring an edge only changes which chunk a module lands in, never whether an
 * import resolves: if the importer were used after all, the target falls back to rolldown's default split.
 * Keep this list to measured cases (pairs of [importer, target] path tests).
 */
const PHANTOM_EDGES = [
	[/[\\/]@threlte[\\/]extras[\\/]dist[\\/]hooks[\\/]useKtx2\.js$/, /[\\/]three[\\/]examples[\\/]jsm[\\/]loaders[\\/]KTX2Loader\.js$/],
	// boot-diet-2 (2.10.0): the same barrel's <Environment> and <TransformControls>, neither rendered by the app. The sky
	// code imports EXRLoader / HDRLoader on demand, and only the editor's own gizmo uses three's TransformControls, yet
	// /play's boot carried all of them plus three's own fflate copy (57 KB raw).
	[/[\\/]@threlte[\\/]extras[\\/]dist[\\/]components[\\/]environment[\\/]Environment[\\/]Environment\.svelte$/, /[\\/]three[\\/]examples[\\/]jsm[\\/]loaders[\\/](?:EXR|RGBE|HDR)Loader\.js$/],
	[/[\\/]@threlte[\\/]extras[\\/]dist[\\/]components[\\/]controls[\\/]TransformControls[\\/]TransformControls\.svelte$/, /[\\/]three[\\/]examples[\\/]jsm[\\/]controls[\\/]TransformControls\.js$/]
];

/** is this one of the importers above? vite.config.ts marks them side-effect free too: with only one of the two cuts
 * the target stays on the boot @param {string} id @returns {boolean} */
const phantomImporter = (id) => PHANTOM_EDGES.some(([from]) => from.test(id));

/** the graph without the phantom edges (records copied only where an edge is dropped) @param {Map<string, any>} modules */
function withoutPhantomEdges(modules) {
	let out = modules;
	for (const [id, m] of modules) {
		const drop = PHANTOM_EDGES.filter(([from]) => from.test(id));
		if (!drop.length) continue;
		const imports = m.imports.filter((/** @type {string} */ d) => !drop.some(([, to]) => to.test(d)));
		if (imports.length === m.imports.length) continue;
		if (out === modules) out = new Map(modules);
		out.set(id, { ...m, imports });
	}
	return out;
}

function classifyBootModules(graph, { mergeBelow = 0, protect = PROTECTED_ROUTE, primes = PLAYER_PRIMES, relax = true, growth = GROWTH_CAP, afterBoot = AFTER_BOOT, later = process.env.TP_BOOT_CHUNKS_LATER === '0' ? null : PLAY_LATER_RE } = {}) {
	const mods = withoutPhantomEdges(graph.modules);
	const entries = [...mods.keys()].filter((id) => mods.get(id).isEntry);
	const nodeOf = new Map();
	for (const id of entries) {
		const m = NODE_RE.exec(id);
		if (m) nodeOf.set(id, Number(m[1]));
	}
	const layout = [...nodeOf].find(([, n]) => n === 0)?.[0];
	const pageNodes = [...nodeOf].filter(([, n]) => n >= 1).sort((a, b) => a[1] - b[1]);
	/** @type {Map<string, string>} */
	const out = new Map();
	if (!layout || !pageNodes.length) return { names: out, order: [] }; // not a kit client build (the SSR pass): change nothing
	const shared = entries.filter((id) => !nodeOf.has(id));
	// the pages whose lazy loads a merge may never change: the play entry (94: a player fetches no
	// editor surface — e2e play-entry §2 checks it chunk by chunk)
	const protectedPages = new Set(pageNodes.filter(([nodeId]) => (mods.get(nodeId)?.imports || []).some((d) => protect.test(d))).map(([, page]) => String(page)));

	const walk = (roots, dynamic) => {
		const seen = new Set();
		const stack = [...roots];
		while (stack.length) {
			const id = stack.pop();
			if (seen.has(id)) continue;
			seen.add(id);
			const m = mods.get(id);
			if (!m) continue;
			for (const d of dynamic ? [...m.imports, ...m.dynamicImports] : m.imports) {
				// another page's node is another page: app.js's `() => import('./nodes/N.js')` is the router
				if (nodeOf.has(d) && !roots.includes(d)) continue;
				if (UNRENDERED_BARREL_MEMBER.test(d)) continue;
				if (!seen.has(d)) stack.push(d);
			}
		}
		return seen;
	};

	/** @type {Map<string, Set<number>>} */ const B = new Map();
	for (const [nodeId, page] of pageNodes) for (const id of walk([...shared, layout, nodeId], false)) (B.get(id) || B.set(id, new Set()).get(id)).add(page);

	// diet-2110: a listed module no page boots rides the PLAY_LATER group when all it needs is there or on /play's boot
	if (later && protectedPages.size) {
		const onPlay = (/** @type {string} */ id) => [...(B.get(id) || [])].some((p) => protectedPages.has(String(p)));
		const home = [...mods.keys()].find((id) => later.test(id) && B.has(id) && !onPlay(id));
		for (let more = !!home; more; ) {
			more = false;
			for (const [id, m] of mods) {
				if (B.has(id) || !later.test(id) || !m.imports.every((d) => onPlay(d) || (later.test(d) && B.has(d)))) continue;
				B.set(id, new Set(B.get(home)));
				more = true;
			}
		}
	}

	const key = (s) => [...s].sort((a, b) => a - b).join('-');
	// the lazy entries (import() targets, not page nodes) each page can reach, and what each one loads
	const lazyEntries = new Set();
	for (const m of mods.values()) for (const d of m.dynamicImports) if (!nodeOf.has(d) && mods.has(d)) lazyEntries.add(d);
	/** @type {Map<string, Set<string>>} module -> lazy entries whose static closure holds it */
	const loadedBy = new Map();
	for (const L of lazyEntries) for (const id of walk([L], false)) (loadedBy.get(id) || loadedBy.set(id, new Set()).get(id)).add(L);
	/** @type {Map<number, Set<string>>} */
	const lazyOnPage = new Map();
	for (const [nodeId, page] of pageNodes) {
		const reach = walk([...shared, layout, nodeId], true);
		lazyOnPage.set(page, new Set([...lazyEntries].filter((L) => reach.has(L))));
	}

	// THE SIGNATURE = when m runs, on every page: at boot (B), or on the first load of one of the lazy
	// entries that page can reach whose static closure holds m. Two modules with one signature load
	// at the same moments everywhere, so merging them changes nothing a page fetches or runs.
	const ids = [...mods.keys()].sort();
	const indexOf = new Map(ids.map((id, i) => [id, i]));
	/** @type {Map<string, string>} */
	const sig = new Map();
	for (const [id, b] of B) {
		if (kitOwned(id) || mods.get(id)?.isEntry) continue;
		const parts = ['b' + key(b)];
		for (const [, page] of pageNodes) {
			if (b.has(page)) continue;
			const by = [...(loadedBy.get(id) || [])].filter((L) => lazyOnPage.get(page).has(L));
			if (by.length) parts.push(page + ':' + by.map((L) => indexOf.get(L)).sort((x, y) => x - y).join(','));
		}
		sig.set(id, parts.join('|'));
	}
	// the fixpoint: drop a module with a static dependency that is not still in (style modules are
	// modules here like any other — left out, one shared stylesheet rode into the first group that
	// imported it and tied every page to the kit page's chunk). What
	// stays is closed under static imports, so a group chunk imports only group chunks — and only
	// ones that load at the same moments or earlier, which is why the group graph has no cycles.
	let changed = true;
	while (changed) {
		changed = false;
		for (const id of sig.keys()) {
			if (mods.get(id).imports.some((d) => !sig.has(d))) {
				sig.delete(id);
				changed = true;
			}
		}
	}
	// SMALL GROUPS MERGE, within one set of boot pages only. ~130 groups are editor boot code split
	// only by WHICH lazy entries reach each piece on the play page; most are a few KB. A small group
	// joins the group (same boot pages, so no page's boot changes) whose lazy triggers are most like
	// its own; the cost is that a page loading such code LAZILY may fetch a little more, a little
	// sooner. A merge that would make two groups import each other is refused.
	/** @type {Map<string, {boot: string, trig: Set<string>, size: number, members: string[]}>} */
	const groups = new Map();
	for (const [id, s] of sig) {
		let g = groups.get(s);
		if (!g) {
			const [boot, ...lazy] = s.split('|');
			const trig = new Set();
			for (const part of lazy) {
				const [page, list] = part.split(':');
				for (const L of list.split(',')) trig.add(page + ':' + L);
			}
			groups.set(s, (g = { boot, bootPages: new Set(boot.slice(1).split('-')), trig, size: 0, members: [] }));
		}
		g.size += mods.get(id).size || 0;
		g.members.push(id);
	}
	// diet-2110 (PLAY_LATER): the listed modules and every static dependency a protected page does not boot, one group per set
	// of boot pages. The set is closed under static imports outside the page's boot, so nothing it needs loads after it.
	/** @type {Map<string, {boot: string, bootPages: Set<string>, trig: Set<string>, size: number, members: string[]}>} */
	const latered = new Map();
	if (later && protectedPages.size) {
		const off = (/** @type {string} */ id) => sig.has(id) && ![...B.get(id)].some((p) => protectedPages.has(String(p)));
		const seeds = [...sig.keys()].filter((id) => later.test(id) && off(id));
		const seen = new Set();
		const stack = [...seeds];
		while (stack.length) {
			const id = stack.pop();
			if (seen.has(id) || !off(id)) continue;
			seen.add(id);
			stack.push(...mods.get(id).imports);
		}
		for (const [k, g] of [...groups]) {
			const took = g.members.filter((id) => seen.has(id));
			if (!took.length) continue;
			let into = latered.get(g.boot);
			if (!into) latered.set(g.boot, (into = { boot: g.boot, bootPages: g.bootPages, trig: new Set(), size: 0, members: [] }));
			for (const t of g.trig) into.trig.add(t);
			for (const id of took) {
				into.members.push(id);
				into.size += mods.get(id).size || 0;
				g.size -= mods.get(id).size || 0;
			}
			g.members = g.members.filter((id) => !seen.has(id));
			if (!g.members.length) groups.delete(k);
		}
	}
	// mac-export-file-diet — WHICH OF A PROTECTED PAGE'S LAZY LOADS A PLAYER CAN START. Walk from the page's roots
	// over static AND dynamic imports, but never THROUGH a module that boots on another page and not on this one
	// (an editor or kit surface; the primes excepted) or the debug hook table. A lazy entry the walk reaches is a
	// player trigger, including such a module itself when player code imports it directly (counted, so the rule
	// stays on the safe side). A lazy entry it never reaches can only be started by code inside an editor chunk,
	// and /play fetching an editor chunk is already e2e play-entry's red. So two small groups that NO player
	// trigger fetches on the page may merge there too: nothing a player fetches changes. On v1.88.0, 750 of
	// /play's 941 lazy entries are player triggers, and 39 editor-only groups were kept apart for the rest.
	// relax: false (TP_BOOT_CHUNKS_RELAX=0) is the exact rule, the build byte-identical to v1.88.0's.
	/** @type {Set<string>} page + ':' + lazy-entry index, as in a group's triggers */
	const playerTrig = new Set();
	// vr-bootkeep-shrink — the player triggers on a protected page that every player fires right after boot (afterBoot;
	// null = off, TP_BOOT_CHUNKS_VR=0). Pass 2 lets two groups that such a load fetches BOTH merge there (primedMerge in
	// mergeSmallGroups): every player already fetches both, so a session fetches the same code; a rarer trigger of one
	// (an agent's panel message, a VR panel) fetches the other a little sooner. The editor boots the same modules in
	// fewer files.
	/** @type {Set<string>} */
	const primedTrig = new Set();
	if (relax) {
		for (const [nodeId, page] of pageNodes) {
			if (!protectedPages.has(String(page))) continue;
			const roots = [...shared, layout, nodeId];
			const stop = (id) => !roots.includes(id) && (DEBUG_ONLY.test(id) || (B.has(id) && !B.get(id).has(page) && !primes.test(id)));
			const seen = new Set();
			const stack = [...roots];
			while (stack.length) {
				const id = stack.pop();
				if (seen.has(id)) continue;
				seen.add(id);
				const m = mods.get(id);
				if (!m || stop(id)) continue;
				for (const d of [...m.imports, ...m.dynamicImports]) {
					if (nodeOf.has(d) && !roots.includes(d)) continue;
					if (UNRENDERED_BARREL_MEMBER.test(d)) continue;
					if (!seen.has(d)) stack.push(d);
				}
			}
			// the after-boot loads here: the priming module's import()s when it boots on this page, + the mounted ones
			const primed = new Set();
			if (afterBoot) {
				for (const [id, m] of mods) if (afterBoot.priming.test(id) && B.get(id)?.has(page)) for (const d of m.dynamicImports) primed.add(d);
				if ([...primed].some((d) => afterBoot.mountedBy.test(d))) for (const id of mods.keys()) if (afterBoot.mounted.test(id)) primed.add(id);
			}
			for (const L of lazyOnPage.get(page)) {
				if (!seen.has(L)) continue;
				playerTrig.add(page + ':' + indexOf.get(L));
				if (primed.has(L)) primedTrig.add(page + ':' + indexOf.get(L));
			}
		}
	}
	if (mergeBelow > 0) {
		// pass 1 is the rule as it was (every /play trigger protected): v1.88.0's groups, byte-identical
		mergeSmallGroups(groups, mods, sig, mergeBelow, protectedPages);
		if (relax) {
			// pass 2 merges what no player trigger fetches on /play, under the GROWTH CAP: a lazy load a user can
			// start (any trigger but a non-player one on /play — the editor's, the kit page's, a player's) fetches
			// no more module source than after pass 1 (GROWTH_CAP 0). One pass with the relaxed rule instead
			// (measured: 128 groups) let the kit page's first units / rowFit load grow 26-34 % gz.
			const base = new Map();
			for (const g of groups.values()) for (const t of g.trig) base.set(t, (base.get(t) || 0) + g.size);
			mergeSmallGroups(groups, mods, sig, mergeBelow, protectedPages, { playerTrig, primedTrig, base, growth });
		}
	}
	for (const [boot, g] of latered) groups.set('later|' + boot, { ...g, primed: true }); // after the merges: nothing else rides it
	// GROUP NAMES follow rolldown's own convention — the chunk is named after its largest module —
	// because suites name chunks (play-entry's runtime allowlist: addObjects, waterActions, …); a name
	// two groups would share gets the group's hash. Names are labels only: files are content-hashed.
	const taken = new Set();
	for (const [k, g] of [...groups].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
		const big = [...g.members].sort((x, y) => (mods.get(y).size || 0) - (mods.get(x).size || 0) || (x < y ? -1 : 1))[0];
		let name = g.primed ? AFTER_BOOT_CHUNK : baseName(big);
		if (!name || taken.has(name)) name = (name || 'boot') + '-' + shortHash(k);
		taken.add(name);
		for (const id of g.members) out.set(id, name);
	}
	// THE ORDER rolldown must capture the groups in: a group's dependencies' groups FIRST. Rolldown
	// pulls a captured module's dependencies into the group being built unless they are already
	// captured, so capturing importers first would drag shared code into the wrong (later) group.
	/** @type {Map<string, Set<string>>} */
	const deps = new Map();
	for (const name of new Set(out.values())) deps.set(name, new Set());
	for (const [id, name] of out) for (const d of mods.get(id).imports) { const dn = out.get(d); if (dn && dn !== name) deps.get(name).add(dn); }
	/** @type {string[]} */
	const order = [];
	const state = new Map(); // 1 = on the stack, 2 = placed
	const visit = (name) => {
		if (state.get(name) === 2) return true;
		if (state.get(name) === 1) return false; // a cycle — the signature rule says this cannot happen
		state.set(name, 1);
		for (const d of [...deps.get(name)].sort()) if (!visit(d)) return false;
		state.set(name, 2);
		order.push(name);
		return true;
	};
	for (const name of [...deps.keys()].sort()) if (!visit(name)) throw new Error('boot-chunk-groups: a cycle between groups at ' + name);
	return { names: out, order, sigs: sig };
}

/**
 * Greedy, deterministic. The smallest group under `below` bytes (module source) first; it may join a
 * group B with the same boot pages when that costs nothing on B's side or little on A's:
 *   · every lazy trigger of A already loads B (A's triggers within B's) — A's triggers fetch nothing
 *     new, and B's other triggers fetch A, which is small; or
 *   · B is small too (under `below`) — either side's triggers fetch at most one small group more.
 * Among those, the cheapest: |A's triggers not B's| x size(B) + |B's triggers not A's| x size(A),
 * then the more similar, then the name. Never a merge that closes a cycle in the group graph.
 * Mutates `groups`.
 */
function mergeSmallGroups(groups, mods, sig, below, protectedPages = new Set(), relaxed = null) {
	const playerTrig = relaxed?.playerTrig ?? null;
	const primedTrig = relaxed?.primedTrig ?? new Set();
	// the growth cap's ledger: module source each trigger fetches now (pass 2 only)
	const fetched = relaxed ? new Map(relaxed.base) : null;
	const capped = (/** @type {string} */ t) => !(protectedPages.has(t.slice(0, t.indexOf(':'))) && !playerTrig?.has(t));
	// vr-bootkeep-shrink: a load every player makes right after boot fetches both groups on the protected page
	const primedMerge = (a, b, p) => !!playerTrig && touchesPage(a.trig, p, primedTrig) && touchesPage(b.trig, p, primedTrig);
	const fits = (t, more) => !fetched || !capped(t) || fetched.get(t) + more <= relaxed.base.get(t) * (1 + relaxed.growth);
	const keyOf = new Map(); // module -> current group key
	for (const [k, g] of groups) for (const id of g.members) keyOf.set(id, k);
	const depsOf = (k) => {
		const out = new Set();
		for (const id of groups.get(k).members) for (const d of mods.get(id).imports) { const dk = keyOf.get(d); if (dk && dk !== k) out.add(dk); }
		return out;
	};
	const deps = new Map([...groups.keys()].map((k) => [k, depsOf(k)]));
	const reaches = (from, to, skipDirect) => {
		const seen = new Set();
		const stack = [...deps.get(from)].filter((d) => !(skipDirect && d === to));
		while (stack.length) {
			const k = stack.pop();
			if (k === to) return true;
			if (seen.has(k)) continue;
			seen.add(k);
			for (const d of deps.get(k)) stack.push(d);
		}
		return false;
	};
	const jaccard = (a, b) => {
		if (!a.size && !b.size) return 1;
		let i = 0;
		for (const x of a) if (b.has(x)) i++;
		return i / (a.size + b.size - i);
	};
	for (;;) {
		const small = [...groups].filter(([, g]) => g.size < below).sort((x, y) => x[1].size - y[1].size || (x[0] < y[0] ? -1 : 1));
		let merged = false;
		for (const [ak, a] of small) {
			const options = [...groups]
				.filter(([bk, b]) => bk !== ak && b.boot === a.boot)
				.map(([bk, b]) => {
					const aOnly = [...a.trig].filter((t) => !b.trig.has(t)).length;
					const bOnly = [...b.trig].filter((t) => !a.trig.has(t)).length;
					// a protected page's lazy loads stay exactly as they were: same triggers there, or no merge —
					// unless no player trigger fetches either group there (mac-export-file-diet, playerTrig)
					// (vr-bootkeep-shrink: or every player fetches both there right after boot, primedMerge)
					const primed = new Set([...protectedPages].filter((p) => primedMerge(a, b, p)));
					const same = [...protectedPages].every((p) => sameOnPage(a.trig, b.trig, p) || (!!playerTrig && !touchesPage(a.trig, p, playerTrig) && !touchesPage(b.trig, p, playerTrig)) || primed.has(p));
					// pass 2: no trigger a user can start fetches more than the cap allows (a primed page's: what every
					// player fetches after boot anyway)
					const free = (t) => primed.has(t.slice(0, t.indexOf(':')));
					const grows = [...a.trig].every((t) => b.trig.has(t) || free(t) || fits(t, b.size)) && [...b.trig].every((t) => a.trig.has(t) || free(t) || fits(t, a.size));
					return { bk, b, primed: primed.size > 0, ok: same && grows && (aOnly === 0 || b.size < below), cost: aOnly * b.size + bOnly * a.size, sim: jaccard(a.trig, b.trig) };
				})
				.filter((o) => o.ok)
				.sort((x, y) => x.cost - y.cost || y.sim - x.sim || (x.bk < y.bk ? -1 : 1));
			for (const { bk, b, primed } of options) {
				// merging a into b closes a cycle iff one already reaches the other through a third group
				if (reaches(ak, bk, true) || reaches(bk, ak, true)) continue;
				// THE CLOSURE RULE: whatever loads the merged group must already have loaded every group it
				// imports (that group boots on the page, or the same lazy trigger loads it) — or a merge
				// with a group that imports some page's boot code drags that code into another page's
				// lazy load (measured: the kit page's first lazy chunk went from 18 files to 4 MB more)
				const trig = new Set([...a.trig, ...b.trig]);
				const covered = (dk) => {
					const d = groups.get(dk);
					for (const t of trig) if (!d.trig.has(t) && !d.bootPages.has(t.slice(0, t.indexOf(':')))) return false;
					return true;
				};
				if (![...deps.get(ak), ...deps.get(bk)].every((dk) => dk === ak || dk === bk || covered(dk))) continue;
				if (fetched) {
					for (const t of a.trig) if (!b.trig.has(t)) fetched.set(t, fetched.get(t) + b.size);
					for (const t of b.trig) if (!a.trig.has(t)) fetched.set(t, fetched.get(t) + a.size);
				}
				for (const id of a.members) keyOf.set(id, bk);
				b.members.push(...a.members);
				b.size += a.size;
				for (const t of a.trig) b.trig.add(t);
				if (primed || a.primed) b.primed = true;
				groups.delete(ak);
				deps.delete(ak);
				for (const [k, set] of deps) if (set.delete(ak) && k !== bk) set.add(bk);
				const bd = deps.get(bk);
				bd.delete(ak);
				for (const id of b.members) for (const d of mods.get(id).imports) { const dk = keyOf.get(d); if (dk && dk !== bk) bd.add(dk); }
				merged = true;
				break;
			}
			if (merged) break;
		}
		if (!merged) return;
	}
}

/** does any trigger of `trig` on `page` belong to `set` @param {Set<string>} trig @param {string} page @param {Set<string>} set */
function touchesPage(trig, page, set) {
	for (const t of trig) if (t.slice(0, t.indexOf(':')) === page && set.has(t)) return true;
	return false;
}

/** do two trigger sets agree on one page @param {Set<string>} a @param {Set<string>} b @param {string} page */
function sameOnPage(a, b, page) {
	const on = (s) => [...s].filter((t) => t.slice(0, t.indexOf(':')) === page).sort().join('|');
	return on(a) === on(b);
}

/** a module id's file name without extension or query (`/x/addObjects.js?v` -> `addObjects`) @param {string} id */
function baseName(id) {
	const file = String(id).split('?')[0].split(/[\\/]/).pop() || '';
	return file.replace(/\.[^.]*$/, '').replace(/[^\w$-]/g, '_');
}

/** FNV-1a, base 36 @param {string} s */
function shortHash(s) {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
	return h.toString(36);
}

/** read the whole module graph through rolldown's chunking context, from any one module */
function graphFrom(startId, ctx) {
	const modules = new Map();
	const stack = [startId];
	while (stack.length) {
		const id = stack.pop();
		if (modules.has(id)) continue;
		const info = ctx.getModuleInfo(id);
		if (!info) continue;
		const imports = [...(info.importedIds || [])];
		const dynamicImports = [...(info.dynamicallyImportedIds || [])];
		modules.set(id, { imports, dynamicImports, isEntry: !!info.isEntry, size: typeof info.code === 'string' ? info.code.length : 0 });
		for (const d of [...imports, ...dynamicImports, ...(info.importers || []), ...(info.dynamicImporters || [])]) if (!modules.has(d)) stack.push(d);
	}
	return { modules };
}

/**
 * The rolldown groups: `slots` entries, slot i capturing the i-th group of the dependency order at
 * priority `base + slots - i` (so dependencies are captured first). One classification per build
 * pass — ONE config object serves the client pass and the SSR one, and rolldown hands the same
 * chunking `ctx` to every call of one pass, so the classification is keyed by it. A build with more
 * groups than slots leaves the rest to the default split (the build log says so).
 */
function bootChunkGroups({ slots = 640, base = 100, mergeBelow = Number(process.env.TP_BOOT_CHUNKS_MERGE ?? 262144), relax = process.env.TP_BOOT_CHUNKS_RELAX !== '0', afterBoot = process.env.TP_BOOT_CHUNKS_VR === '0' ? null : AFTER_BOOT } = {}) {
	/** @type {{names: Map<string, string>, order: string[], slotOf: Map<string, number>} | null} */
	let plan = null;
	let forCtx = null;
	let lastGraph = null;
	const planFor = (/** @type {string} */ id, /** @type {any} */ ctx) => {
		if (!plan || forCtx !== ctx) {
			lastGraph = graphFrom(id, ctx);
			const { names, order, sigs } = classifyBootModules(lastGraph, { mergeBelow, relax, afterBoot });
			plan = { names, order, slotOf: new Map(order.map((n, i) => [n, i])) };
			forCtx = ctx;
			if (process.env.TP_BOOT_CHUNKS_DUMP && names.size) require('fs').writeFileSync(process.env.TP_BOOT_CHUNKS_DUMP, JSON.stringify({ names: [...names], sigs: [...(sigs || [])], graph: process.env.TP_BOOT_CHUNKS_GRAPH ? [...lastGraph.modules] : undefined }));
			if (names.size) console.log(`boot-chunk-groups: ${names.size} modules into ${order.length} groups` + (order.length > slots ? ` (${order.length - slots} over the ${slots} slots keep the default split)` : ''));
		}
		return plan;
	};
	return Array.from({ length: slots }, (_, i) => ({
		name: (/** @type {string} */ id, /** @type {any} */ ctx) => {
			const p = planFor(id, ctx);
			const n = p.names.get(id);
			return n !== undefined && p.slotOf.get(n) === i ? n : null;
		},
		// kit sets preserveEntrySignatures 'strict', which requires this ON; every group is closed under
		// static imports (styles aside) and its dependencies' groups were captured before it
		includeDependenciesRecursively: true,
		priority: base + slots - i
	}));
}

/**
 * Lazy modules that must keep a file of their own: never merged, nor is a leaf that leans on one. The vector check gates what a
 * peer sends (vectorGate.js), so it is small, fetched when the first shape arrives, and a test can hold it back. acorn
 * (115 KB) is fetched by a played game only when its scene has a behaviour, and then without the editing tools.
 */
const LAZY_DEP_APART = /[\\/]src[\\/]lib[\\/]vector[\\/]vectorCore\.js$|[\\/]node_modules[\\/]acorn[\\/]/;

/**
 * 20-file-diet (EDIT-10) — TINY LAZY LEAVES THAT ONE MODULE LOADS RIDE ONE FILE. A lazy leaf is a small module whose
 * ONLY importer is a single `import()` in one other module and that no boot page runs (not in `bootNames`, no static
 * importer, not an entry). The leaves one importer fetches (the debug hooks, the VR mounts Scene opens, the Inspector's
 * conditional rows) were one build file each, a few hundred bytes apiece. The siblings of one importer, when there are
 * two or more and together under `maxTotal` source bytes, share ONE file. Only lazy code moves: no page's boot module
 * set changes, no static import is added, and a leaf is still fetched only after its importer ran (the file just holds
 * its siblings too, a few KB). `?query` modules (?raw, ?svelte styles), node_modules, virtual modules and entries never
 * group; only the app's own files (a path under src/) do. Pure function over the same graph as classifyBootModules (unit-tested).
 * @param {{modules: Map<string, {imports: string[], dynamicImports: string[], isEntry: boolean, size: number}>}} graph
 * @param {Map<string, string>} bootNames modules a boot group already holds
 * @returns {Map<string, string>} module id -> lazy group name
 */
function classifyLazyLeaves(graph, bootNames, { maxSize = 4096, maxTotal = 16384, sigs = null, maxLazyDeps = 0 } = {}) {
	const staticBy = new Map();
	const dynBy = new Map();
	for (const [id, m] of graph.modules) {
		for (const t of m.imports) (staticBy.get(t) || staticBy.set(t, new Set()).get(t)).add(id);
		for (const t of m.dynamicImports) (dynBy.get(t) || dynBy.set(t, new Set()).get(t)).add(id);
	}
	// what loading a leaf pulls in from the BOOT groups its static closure holds. Siblings with a different
	// pull stay apart, or a page that fetches one would fetch the other's dependencies too (play-entry: nodeTypePrefs).
	// With `sigs` (classifyBootModules' module -> "b<pages>|..."), a pulled group the fetching page already booted does not
	// count: it is FREE when it is in the importer's own static closure, or when every page that boots the importer's
	// group boots it too, or every page does. Before this the pull key split every sibling set in the client build.
	/** @type {Map<string, Set<string>>} group -> pages that boot every module of it */
	const groupPages = new Map();
	if (sigs) {
		for (const [id, g] of bootNames) {
			const pages = new Set(String(sigs.get(id) ?? '').split('|')[0].replace(/^b/, '').split('-').filter(Boolean));
			const had = groupPages.get(g);
			groupPages.set(g, had ? new Set([...had].filter((p) => pages.has(p))) : pages);
		}
	}
	const allPages = new Set([...groupPages.values()].flatMap((s) => [...s]));
	const closure = (/** @type {string} */ id) => {
		const seen = new Set([id]);
		const out = new Set();
		const stack = [id];
		while (stack.length) {
			for (const t of graph.modules.get(stack.pop())?.imports || []) {
				if (seen.has(t)) continue;
				seen.add(t);
				if (bootNames.has(t)) out.add(bootNames.get(t));
				else stack.push(t);
			}
		}
		return out;
	};
	const pull = (/** @type {string} */ id, /** @type {string} */ importer) => {
		let out = closure(id);
		if (sigs) {
			const free = closure(importer);
			const own = bootNames.get(importer);
			if (own) free.add(own);
			const ip = own ? groupPages.get(own) : null;
			out = new Set([...out].filter((g) => {
				if (free.has(g)) return false;
				const gp = groupPages.get(g);
				if (!gp) return true;
				return !((ip && ip.size && [...ip].every((p) => gp.has(p))) || [...allPages].every((p) => gp.has(p)));
			}));
		}
		return [...out].sort().join(',');
	};
	/** static dependencies of a leaf that no boot group holds: they ride its file, so a sibling's fetch takes them too */
	const lazyDeps = (/** @type {string} */ id) => {
		const seen = new Set([id]);
		const stack = [id];
		let n = 0;
		while (stack.length) {
			for (const t of graph.modules.get(stack.pop())?.imports || []) {
				if (seen.has(t)) continue;
				seen.add(t);
				if (LAZY_DEP_APART.test(t)) return Infinity;
				if (!bootNames.has(t)) {
					n++;
					stack.push(t);
				}
			}
		}
		return n;
	};
	const byImporter = new Map();
	for (const [id, m] of graph.modules) {
		if (bootNames.has(id) || m.isEntry || m.size > maxSize || !/[\\/]src[\\/]/.test(id) || id.includes('?') || /[\\/]node_modules[\\/]/.test(id) || kitOwned(id)) continue;
		if (staticBy.get(id)?.size || dynBy.get(id)?.size !== 1) continue;
		const imp = [...dynBy.get(id)][0];
		if (LAZY_LEAF_APART.test(imp)) continue;
		if (LAZY_DEP_APART.test(id) || lazyDeps(id) > maxLazyDeps) continue;
		// leaves of one BOOT chunk's modules are fetched after that chunk, whichever module asks: they share a key
		const x = (bootNames.get(imp) ?? imp) + '\n' + pull(id, imp);
		(byImporter.get(x) || byImporter.set(x, []).get(x)).push([id, m.size]);
	}
	const names = new Map();
	for (const [x, leaves] of byImporter) {
		if (leaves.length < 2) continue;
		leaves.sort((a, b) => a[1] - b[1]);
		let total = 0;
		const kept = [];
		for (const l of leaves) {
			if (total + l[1] > maxTotal) break;
			total += l[1];
			kept.push(l);
		}
		if (kept.length < 2) continue;
		const name = `lazy-${baseName(x.split('\n')[0])}-${shortHash(x)}`;
		for (const [id] of kept) names.set(id, name);
	}
	return names;
}

/** importers whose leaves stay one file each: Scene mounts its VR leaves for the editor and, under other conditions, on
 * /play, and one file for both made a built /play fetch the nodeTypePrefs boot chunk (e2e play-entry §2, measured).
 * debugHooks.js (W2 train 1, measured): its leaves gameKit / gameMenusKit / behaviours/debugHook statically reach boot
 * modules no boot group names (the kit client, shortcuts, playMode, gameShellWire); one file for the siblings took those
 * boot modules AND the siblings' lazy halves (acorn, behaviours/*, arTable, the VR radial menu) into one chunk that both
 * pages then fetched at boot: /play +41 KB gz against v1.99.1. Apart, the boot set is what it was.
 * Nodes.svelte (20-file-diet-2): FlowCodePane statically imports graphLayout, a member of the hand-made node-editor-tools
 * group, so its file would be that group's static importer (check-lazy-groups). */
const LAZY_LEAF_APART = /[\\/]components[\\/]Scene\.svelte\n?|[\\/]lib[\\/]debugHooks\.js\n?|[\\/]editors[\\/]Nodes\.svelte\n?/;

/** the ONE rolldown group for classifyLazyLeaves: below the boot groups and the hand-made lazy groups (priority 50) */
function lazyLeafGroup({ priority = 40 } = {}) {
	let forCtx = null;
	let names = new Map();
	return {
		name: (/** @type {string} */ id, /** @type {any} */ ctx) => {
			if (forCtx !== ctx) {
				forCtx = ctx;
				const graph = graphFrom(id, ctx);
				const boot = classifyBootModules(graph, { mergeBelow: Number(process.env.TP_BOOT_CHUNKS_MERGE ?? 262144), relax: process.env.TP_BOOT_CHUNKS_RELAX !== '0', afterBoot: process.env.TP_BOOT_CHUNKS_VR === '0' ? null : AFTER_BOOT });
				// build-diet (2.4.0): 12 KB / 48 KB / 4 deps -> 16 KB / 64 KB / 8 deps. Measured on main 809e3a626: 24 -> 28
				// leaves, the full build 880 -> 874 files, play boot 1713.2 -> 1713.0 KB gz (the boot sets are untouched; only
				// lazy siblings of one importer share a bigger file, fetched after that importer ran, as before).
				// 2.6.0: 64 -> 80 KB: one more Inspector section pushed the largest leaf out, and its five lazy deps with it
				// 2.7.0 (fur): 8 -> 12 deps: the full build 869 -> 858 files, play boot unchanged; the vector
				// check and acorn stay files of their own (LAZY_DEP_APART).
				names = classifyLazyLeaves(graph, boot.names, { sigs: boot.sigs, maxSize: 16384, maxTotal: 81920, maxLazyDeps: 12 });
				if (process.env.TP_BOOT_CHUNKS_DUMP && names.size) require('fs').appendFileSync(process.env.TP_BOOT_CHUNKS_DUMP + '.lazy', JSON.stringify([...names]) + '\n');
				if (names.size) console.log(`boot-chunk-groups: ${names.size} lazy leaves into ${new Set(names.values()).size} files`);
			}
			return names.get(id) ?? null;
		},
		// kit's preserveEntrySignatures 'strict' needs this ON: a leaf's lazy-only static dependencies ride its file
		includeDependenciesRecursively: true,
		priority
	};
}

module.exports = { phantomImporter, bootChunkGroups, classifyLazyLeaves, lazyLeafGroup, classifyBootModules, kitOwned, PLAYER_PRIME_MODULES, PLAYER_PRIME_CHUNKS, PLAYER_PRIMES, AFTER_BOOT_CHUNK, runtimePrimesPattern };
