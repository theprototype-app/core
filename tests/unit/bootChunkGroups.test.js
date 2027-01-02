// @ts-nocheck -- fixture test: hand-built module graphs
// fix-export-files: the chunk-group rule (scripts/boot-chunk-groups.cjs) over small synthetic kit
// graphs — what groups, what does not, the dependency order rolldown is told, and the merge rules.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { phantomImporter, classifyBootModules, classifyLazyLeaves, kitOwned } = require('../../scripts/boot-chunk-groups.cjs');

const N = (n) => `/r/.svelte-kit/generated/build/client-optimized/nodes/${n}.js`;
const START = '/r/node_modules/@sveltejs/kit/src/runtime/client/entry.js';
const APP = '/r/.svelte-kit/generated/build/client-optimized/app.js';

/** spec: { id: [imports, dynamicImports, size?] }; entries are START, APP and the nodes listed */
function graph(spec, nodes = [0, 1, 2]) {
	const modules = new Map();
	const add = (id, imports = [], dynamicImports = [], isEntry = false, size = 100) => modules.set(id, { imports, dynamicImports, isEntry, size });
	add(START, [], [], true);
	add(APP, [], nodes.map(N), true);
	for (const n of nodes) add(N(n), spec[N(n)]?.[0] || [], spec[N(n)]?.[1] || [], true);
	for (const [id, [imp = [], dyn = [], size = 100] = []] of Object.entries(spec)) if (!modules.has(id)) add(id, imp, dyn, false, size);
	return { modules };
}

describe('classifyBootModules', () => {
	it('changes nothing for a graph with no kit client nodes (the SSR pass)', () => {
		const { names, order } = classifyBootModules({ modules: new Map([['/r/src/a.js', { imports: [], dynamicImports: [], isEntry: true }]]) });
		expect(names.size).toBe(0);
		expect(order).toEqual([]);
	});

	it('groups boot code by the pages that boot it; lazy-only code keeps the default split', () => {
		const g = graph({
			[N(2)]: [['/r/src/editor.js', '/r/src/shared.js']],
			[N(3)]: [['/r/src/play.js', '/r/src/shared.js']],
			'/r/src/editor.js': [['/r/src/util.js'], ['/r/src/lazy.js']],
			'/r/src/play.js': [['/r/src/util.js']],
			'/r/src/shared.js': [],
			'/r/src/util.js': [],
			'/r/src/lazy.js': [['/r/src/lazydep.js']],
			'/r/src/lazydep.js': []
		}, [0, 1, 2, 3]);
		const { names, sigs } = classifyBootModules(g);
		expect(sigs.get('/r/src/editor.js')).toBe('b2');
		expect(sigs.get('/r/src/play.js')).toBe('b3');
		expect(sigs.get('/r/src/shared.js')).toBe('b2-3');
		expect(names.get('/r/src/shared.js')).toBe(names.get('/r/src/util.js'));
		expect(new Set([names.get('/r/src/editor.js'), names.get('/r/src/play.js'), names.get('/r/src/shared.js')]).size).toBe(3);
		expect(names.has('/r/src/lazy.js')).toBe(false);
		expect(names.has('/r/src/lazydep.js')).toBe(false);
		// entries and kit's own files are never grouped
		for (const id of [START, APP, N(0), N(2)]) expect(names.has(id)).toBe(false);
	});

	it('diet-2110: listed editor boot code a player loads later is one group, with all it needs that /play does not boot', () => {
		const PLAY = '/r/src/routes/play/+page.svelte';
		const L = (n) => `/r/src/lib/${n}.js`;
		const g = graph({
			[N(2)]: [[L('tours/builtin'), L('placeDrag'), '/r/src/editorOnly.js', L('shared')]],
			[N(3)]: [[PLAY]],
			[PLAY]: [[L('shared')], [L('panelA'), L('panelB')]],
			[L('shared')]: [],
			[L('tours/builtin')]: [[L('tourHelp'), L('shared')]],
			[L('tourHelp')]: [],
			[L('placeDrag')]: [[L('shared')]],
			[L('vr/state')]: [[L('shared')]], // no page boots it
			[L('vr/vrGrip')]: [[L('lazyOnly')]], // needs something that is on no boot: stays apart
			[L('lazyOnly')]: [],
			[L('panelA')]: [[L('tours/builtin'), L('vr/state'), L('vr/vrGrip')]],
			[L('panelB')]: [[L('placeDrag')]],
			'/r/src/editorOnly.js': [[L('placeDrag')]]
		}, [0, 1, 2, 3]);
		const { names, order } = classifyBootModules(g);
		const one = names.get(L('placeDrag'));
		expect(one).toBe('vrBootShare');
		for (const m of ['tours/builtin', 'tourHelp', 'vr/state']) expect(names.get(L(m)), m).toBe(one);
		for (const m of ['shared', 'lazyOnly', 'vr/vrGrip']) expect(names.get(L(m)), m).not.toBe(one);
		expect(names.get('/r/src/editorOnly.js')).not.toBe(one);
		expect(order.indexOf(names.get(L('shared')))).toBeLessThan(order.indexOf(one));
		// without the rule the two panels' halves are groups of their own
		const apart = classifyBootModules(g, { later: null }).names;
		expect(apart.get(L('placeDrag'))).not.toBe(apart.get(L('tours/builtin')));
		expect(apart.has(L('vr/state'))).toBe(false);
	});

	it('102-boot-diet-2: a PHANTOM edge (useKtx2 -> KTX2Loader) does not make its target boot code', () => {
		const KTX = '/r/node_modules/three/examples/jsm/loaders/KTX2Loader.js';
		const ZSTD = '/r/node_modules/three/examples/jsm/libs/zstddec.module.js';
		const HOOK = '/r/node_modules/@threlte/extras/dist/hooks/useKtx2.js';
		const spec = {
			[N(2)]: [['/r/src/scene.js']],
			'/r/src/scene.js': [[HOOK], ['/r/src/gltfLoader.js']],
			[HOOK]: [[KTX]],
			[KTX]: [[ZSTD]],
			[ZSTD]: [],
			'/r/src/gltfLoader.js': [[], [KTX]]
		};
		const { names } = classifyBootModules(graph(spec));
		expect(names.has('/r/src/scene.js')).toBe(true);
		expect(names.has(HOOK)).toBe(true);
		expect(names.has(KTX)).toBe(false); // left to the default split: the lazy gltfLoader path fetches it
		expect(names.has(ZSTD)).toBe(false);
		// the counterfactual: the same graph with any OTHER importer keeps the edge, and the loader groups as boot code
		const other = { ...spec, '/r/src/scene.js': [['/r/src/ktxUser.js'], ['/r/src/gltfLoader.js']], '/r/src/ktxUser.js': [[KTX]] };
		delete other[HOOK];
		expect(classifyBootModules(graph(other)).names.has(KTX)).toBe(true);
	});

	it('boot-diet-2: the unused threlte <Environment> and <TransformControls> do not put their loaders on a boot', () => {
		const jsm = '/r/node_modules/three/examples/jsm/';
		const lib = '/r/node_modules/@threlte/extras/dist/components/';
		const ENV = lib + 'environment/Environment/Environment.svelte';
		const TC = lib + 'controls/TransformControls/TransformControls.svelte';
		const [EXR, HDR, RGBE, FFLATE, GIZMO] = ['loaders/EXRLoader.js', 'loaders/HDRLoader.js', 'loaders/RGBELoader.js', 'libs/fflate.module.js', 'controls/TransformControls.js'].map((f) => jsm + f);
		const spec = {
			[N(2)]: [['/r/src/scene.js', '/r/src/gizmo.js']],
			[N(3)]: [['/r/src/scene.js']],
			'/r/src/scene.js': [[ENV, TC], ['/r/src/sky.js']],
			'/r/src/gizmo.js': [[GIZMO]],
			'/r/src/sky.js': [[], [EXR, HDR]],
			[ENV]: [[EXR, RGBE]],
			[TC]: [[GIZMO]],
			[EXR]: [[FFLATE]],
			[RGBE]: [[HDR]],
			[HDR]: [],
			[FFLATE]: [],
			[GIZMO]: []
		};
		const { names, sigs } = classifyBootModules(graph(spec, [0, 1, 2, 3]));
		for (const id of [EXR, HDR, FFLATE]) expect(names.has(id), id).toBe(false);
		// vite.config.ts drops the same importers when they are unused, and nothing else of the barrel
		expect([ENV, TC, GIZMO, lib + 'controls/OrbitControls/OrbitControls.svelte'].map(phantomImporter)).toEqual([true, true, false, false]);
		// the editor's own gizmo still boots with the editor, and only there
		expect(sigs.get(GIZMO)).toBe('b2');
	});

	it('boot-diet-2: src uses none of the threlte parts whose loader edges are treated as phantom', () => {
		const files = readdirSync('src', { recursive: true }).map(String).filter((f) => /\.(svelte|js|ts)$/.test(f));
		expect(files.length).toBeGreaterThan(500);
		const used = [];
		for (const f of files) {
			const text = readFileSync('src/' + f, 'utf8');
			for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@threlte\/extras['"]/g)) for (const n of m[1].split(',')) if (/^\s*(Environment|TransformControls|useKtx2)\b/.test(n)) used.push(f + ': ' + n.trim());
		}
		// a red here: the part is really used now, so take its row out of PHANTOM_EDGES (scripts/boot-chunk-groups.cjs)
		expect(used).toEqual([]);
	});

	it('splits boot code by the lazy entries that fetch it on the OTHER pages (the exact signature)', () => {
		const g = graph({
			[N(2)]: [['/r/src/a.js', '/r/src/b.js']],
			[N(3)]: [[], ['/r/src/la.js', '/r/src/lb.js']],
			'/r/src/a.js': [],
			'/r/src/b.js': [],
			'/r/src/la.js': [['/r/src/a.js']],
			'/r/src/lb.js': [['/r/src/b.js']]
		}, [0, 1, 2, 3]);
		const { names, sigs } = classifyBootModules(g);
		// both boot on the editor; on the play page one comes with la, the other with lb
		expect(sigs.get('/r/src/a.js')).not.toBe(sigs.get('/r/src/b.js'));
		expect(names.get('/r/src/a.js')).not.toBe(names.get('/r/src/b.js'));
		expect(sigs.get('/r/src/a.js')).toMatch(/^b2\|3:/);
	});

	it('a module importing kit runtime code is not grouped, and neither is what imports it', () => {
		const kit = '/r/node_modules/@sveltejs/kit/src/runtime/app/navigation.js';
		expect(kitOwned(kit)).toBe(true);
		const g = graph({
			[N(2)]: [['/r/src/top.js']],
			'/r/src/top.js': [['/r/src/nav.js', '/r/src/leaf.js']],
			'/r/src/nav.js': [[kit]],
			'/r/src/leaf.js': [],
			[kit]: []
		});
		const { names, sigs } = classifyBootModules(g);
		expect(names.has(kit)).toBe(false);
		expect(names.has('/r/src/nav.js')).toBe(false);
		expect(names.has('/r/src/top.js')).toBe(false);
		expect(sigs.get('/r/src/leaf.js')).toBe('b2');
		expect(names.has('/r/src/leaf.js')).toBe(true);
	});

	it('orders groups dependencies first (rolldown captures in that order)', () => {
		const g = graph({
			[N(2)]: [['/r/src/editor.js', '/r/src/common.js']],
			[N(3)]: [['/r/src/common.js']],
			'/r/src/editor.js': [['/r/src/common.js']],
			'/r/src/common.js': []
		}, [0, 1, 2, 3]);
		const { order, names } = classifyBootModules(g);
		expect(order.indexOf(names.get('/r/src/common.js'))).toBeLessThan(order.indexOf(names.get('/r/src/editor.js')));
	});

	describe('merging small groups', () => {
		// editor boot code that the play page fetches through three different lazy entries
		const spec = (sizes) => ({
			[N(2)]: [['/r/src/a.js', '/r/src/b.js', '/r/src/c.js']],
			[N(3)]: [[], ['/r/src/la.js', '/r/src/lb.js', '/r/src/lab.js']],
			'/r/src/a.js': [[], [], sizes.a],
			'/r/src/b.js': [[], [], sizes.b],
			'/r/src/c.js': [[], [], sizes.c],
			'/r/src/la.js': [['/r/src/a.js']],
			'/r/src/lb.js': [['/r/src/b.js']],
			'/r/src/lab.js': [['/r/src/a.js', '/r/src/b.js', '/r/src/c.js']]
		});
		it('off (mergeBelow 0) keeps every exact signature apart', () => {
			const { names } = classifyBootModules(graph(spec({ a: 10, b: 10, c: 10 }), [0, 1, 2, 3]));
			expect(new Set([names.get('/r/src/a.js'), names.get('/r/src/b.js'), names.get('/r/src/c.js')]).size).toBe(3);
		});
		it('small groups with the same boot pages merge', () => {
			const { names } = classifyBootModules(graph(spec({ a: 10, b: 10, c: 10 }), [0, 1, 2, 3]), { mergeBelow: 1000 });
			expect(new Set([names.get('/r/src/a.js'), names.get('/r/src/b.js'), names.get('/r/src/c.js')]).size).toBe(1);
		});
		it('a small group joins a big one only when its every trigger already loads the big one', () => {
			// c is big and only lab fetches it on the play page; a and b are also fetched by la / lb, which
			// would then fetch all of c — refused (and c itself is not small, so it never moves)
			const { names } = classifyBootModules(graph(spec({ a: 10, b: 10, c: 5000 }), [0, 1, 2, 3]), { mergeBelow: 1000 });
			expect(names.get('/r/src/a.js')).not.toBe(names.get('/r/src/c.js'));
			expect(names.get('/r/src/b.js')).not.toBe(names.get('/r/src/c.js'));
		});
		it('groups with different boot pages never merge', () => {
			const g = graph({
				[N(2)]: [['/r/src/x.js', '/r/src/y.js']],
				[N(3)]: [['/r/src/y.js']],
				'/r/src/x.js': [[], [], 10],
				'/r/src/y.js': [[], [], 10]
			}, [0, 1, 2, 3]);
			const { names } = classifyBootModules(g, { mergeBelow: 1000 });
			expect(names.get('/r/src/x.js')).not.toBe(names.get('/r/src/y.js'));
		});
		it('the closure rule: no merge that makes a lazy load pull in a group it did not load before', () => {
			// p (editor boot, play fetches it via lp) imports q (boot on BOTH pages: free on play). r (editor
			// boot, the kit page fetches it via lr) is small too — merging p+r would make the kit page's lr
			// load q, which is boot code of other pages and lazy nowhere on the kit page
			const g = graph({
				[N(2)]: [['/r/src/p.js', '/r/src/r.js']],
				[N(3)]: [['/r/src/q.js'], ['/r/src/lp.js']],
				[N(4)]: [[], ['/r/src/lr.js']],
				'/r/src/p.js': [['/r/src/q.js'], [], 10],
				'/r/src/q.js': [[], [], 5000],
				'/r/src/r.js': [[], [], 10],
				'/r/src/lp.js': [['/r/src/p.js']],
				'/r/src/lr.js': [['/r/src/r.js']]
			}, [0, 1, 2, 3, 4]);
			const { names } = classifyBootModules(g, { mergeBelow: 1000 });
			expect(names.get('/r/src/p.js')).not.toBe(names.get('/r/src/r.js'));
		});
		it('the play page is protected: no merge changes what it fetches lazily', () => {
			// a and b are editor boot code; the play page (routes/play) fetches them through different lazy
			// entries — merging them would make one of its lazy loads fetch the other editor module
			const PLAY = '/r/src/routes/play/+page.svelte';
			const mk = (protectPlay) => graph({
				[N(2)]: [['/r/src/a.js', '/r/src/b.js']],
				[N(3)]: [[protectPlay ? PLAY : '/r/src/routes/other/+page.svelte'], ['/r/src/la.js', '/r/src/lb.js']],
				[PLAY]: [],
				'/r/src/routes/other/+page.svelte': [],
				'/r/src/a.js': [[], [], 10],
				'/r/src/b.js': [[], [], 10],
				'/r/src/la.js': [['/r/src/a.js']],
				'/r/src/lb.js': [['/r/src/b.js']]
			}, [0, 1, 2, 3]);
			const off = classifyBootModules(mk(false), { mergeBelow: 1000 }).names;
			expect(off.get('/r/src/a.js')).toBe(off.get('/r/src/b.js'));
			const on = classifyBootModules(mk(true), { mergeBelow: 1000 }).names;
			expect(on.get('/r/src/a.js')).not.toBe(on.get('/r/src/b.js'));
		});
	});

	describe('mac-export-file-diet: /play loads no player can start', () => {
		// a and b are small editor boot modules; on the play page (node 3) la fetches a and lb fetches b. What
		// starts la / lb there decides whether a player can — the play route itself, or only code past `via`
		const PLAY = '/r/src/routes/play/+page.svelte';
		const PANEL = '/r/src/components/Panel.svelte'; // an editor surface: boots on the editor, not on /play
		const mk = (via, { kit = false } = {}) =>
			graph(
				{
					[N(2)]: [['/r/src/a.js', '/r/src/b.js', PANEL]],
					[N(3)]: [[PLAY]],
					[PLAY]: [[], [via]],
					[PANEL]: [[], ['/r/src/la.js', '/r/src/lb.js'], 10],
					[via]: [[], ['/r/src/la.js', '/r/src/lb.js'], 10],
					'/r/src/a.js': [[], [], 10],
					'/r/src/b.js': [[], [], 10],
					'/r/src/la.js': [['/r/src/a.js']],
					'/r/src/lb.js': [['/r/src/b.js']],
					// a page nobody protects (the kit page's role) that ALSO fetches a and b apart
					...(kit ? { [N(4)]: [[], ['/r/src/lc.js', '/r/src/ld.js']], '/r/src/lc.js': [['/r/src/a.js']], '/r/src/ld.js': [['/r/src/b.js']] } : {})
				},
				kit ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]
			);
		const same = (g, opts) => {
			const { names } = classifyBootModules(g, { mergeBelow: 1000, ...opts });
			return names.get('/r/src/a.js') === names.get('/r/src/b.js');
		};
		it('merges groups that /play fetches only for loads started inside an editor surface', () => {
			expect(same(mk(PANEL))).toBe(true);
			// the exact rule (TP_BOOT_CHUNKS_RELAX=0, v1.88.0's split) keeps them apart
			expect(same(mk(PANEL), { relax: false })).toBe(false);
		});
		it('the debug hook table is not a player path either', () => {
			expect(same(mk('/r/src/lib/debugHooks.js'))).toBe(true);
		});
		it('a load a player can start keeps them apart: lazy player code, or a runtime prime the walk goes through', () => {
			expect(same(mk('/r/src/lib/gameRuntime.js'))).toBe(false); // lazy-only code a player runs
			// addObjects is editor boot code too, but a player fetches it (play-entry's RUNTIME_PRIMES)
			const prime = '/r/src/lib/addObjects.js';
			const g = mk(prime);
			g.modules.get(N(2)).imports.push(prime);
			expect(same(g)).toBe(false);
			// the same module under a name that is not a prime is an editor surface, and the walk stops there
			const other = '/r/src/lib/addThings.js';
			const h = mk(other);
			h.modules.get(N(2)).imports.push(other);
			expect(same(h)).toBe(true);
		});
		it('the growth cap: no merge that changes what another page fetches lazily', () => {
			expect(same(mk(PANEL, { kit: true }))).toBe(false);
			expect(same(mk(PANEL, { kit: true }), { growth: Infinity })).toBe(true);
		});
	});

	describe('vr-bootkeep-shrink: /play loads every player makes right after boot (AFTER_BOOT)', () => {
		// a and b are small editor boot modules. On /play the VR controls (primed after boot by the SDK's refs.js)
		// fetch both; la, a player's own lazy load, also fetches a, and lb (when asked) fetches b alone
		const PLAY = '/r/src/routes/play/+page.svelte';
		const REFS = '/r/src/lib/sdk/refs.js';
		const VRC = '/r/src/lib/vr/vrControls.js';
		const mk = ({ bPrimed = true, kit = false } = {}) =>
			graph(
				{
					[N(2)]: [['/r/src/a.js', '/r/src/b.js']],
					[N(3)]: [[PLAY]],
					[PLAY]: [[REFS], ['/r/src/la.js', '/r/src/lb.js']],
					[REFS]: [[], [VRC]],
					[VRC]: [bPrimed ? ['/r/src/a.js', '/r/src/b.js'] : ['/r/src/a.js']],
					'/r/src/a.js': [[], [], 10],
					'/r/src/b.js': [[], [], 10],
					'/r/src/la.js': [['/r/src/a.js']],
					'/r/src/lb.js': [bPrimed ? [] : ['/r/src/b.js']],
					...(kit ? { [N(4)]: [[], ['/r/src/lc.js', '/r/src/ld.js']], '/r/src/lc.js': [['/r/src/a.js']], '/r/src/ld.js': [['/r/src/b.js']] } : {})
				},
				kit ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]
			);
		const same = (g, opts) => {
			const { names } = classifyBootModules(g, { mergeBelow: 1000, ...opts });
			return names.get('/r/src/a.js') === names.get('/r/src/b.js');
		};
		it('merges two groups the primed VR controls both fetch, though a player load fetches only one', () => {
			expect(same(mk())).toBe(true);
			// named for play-entry's allow list, not after its largest module
			expect(classifyBootModules(mk(), { mergeBelow: 1000 }).names.get('/r/src/a.js')).toBe('vrBootShare');
			// TP_BOOT_CHUNKS_VR=0, and the exact rule, keep them apart
			expect(same(mk(), { afterBoot: null })).toBe(false);
			expect(same(mk(), { relax: false })).toBe(false);
		});
		it('keeps them apart when the primed load fetches only one of them', () => {
			expect(same(mk({ bPrimed: false }))).toBe(false);
		});
		it('a load is primed only through refs.js booting on the page (the same import from elsewhere is not)', () => {
			const g = mk();
			g.modules.get(PLAY).imports = [];
			g.modules.get(PLAY).dynamicImports.push(VRC);
			expect(same(g)).toBe(false);
		});
		it('the growth cap still holds on every other page', () => {
			expect(same(mk({ kit: true }))).toBe(false);
		});
	});

	it('names a group after its largest module, the way rolldown names a chunk', () => {
		const g = graph({
			[N(2)]: [['/r/src/addObjects.js', '/r/src/tiny.js']],
			[N(3)]: [['/r/src/other/addObjects.js']],
			'/r/src/addObjects.js': [['/r/src/tiny.js'], [], 900],
			'/r/src/tiny.js': [[], [], 10],
			'/r/src/other/addObjects.js': [[], [], 50]
		}, [0, 1, 2, 3]);
		const { names } = classifyBootModules(g);
		const a = names.get('/r/src/addObjects.js');
		const b = names.get('/r/src/other/addObjects.js');
		expect([a, b]).toContain('addObjects');
		expect(a).not.toBe(b); // a clash takes the group's hash
		expect(b.startsWith('addObjects')).toBe(true);
	});
});

// export-primes-check (#720 merge condition): the build's PLAYER_PRIMES and e2e play-entry's RUNTIME_PRIMES are ONE
// list (PLAYER_PRIME_MODULES). Red when either pattern names anything else, or play-entry keeps a list of its own.
describe('player primes: one list for the build and play-entry', () => {
	const fs = require('node:fs');
	const path = require('node:path');
	const { PLAYER_PRIME_MODULES, PLAYER_PRIME_CHUNKS, PLAYER_PRIMES, AFTER_BOOT_CHUNK, runtimePrimesPattern } = require('../../scripts/boot-chunk-groups.cjs');
	/** the names an alternation pattern `(?:a|b|c)` lists, separators normalised to '/' */
	const alternation = (re) => {
		const m = /\(\?:([^()]*)\)/.exec(re.source);
		return m ? m[1].split('|').map((s) => s.replace(/\[\\\\\/\]/g, '/').replace(/\\(.)/g, '$1')).sort() : null;
	};

	it('PLAYER_PRIMES names exactly PLAYER_PRIME_MODULES', () => {
		expect(alternation(PLAYER_PRIMES)).toEqual([...PLAYER_PRIME_MODULES].sort());
	});

	it('PLAYER_PRIMES matches each prime module by path (both separators) and nothing next to it', () => {
		for (const m of PLAYER_PRIME_MODULES) {
			expect(PLAYER_PRIMES.test(`/r/src/lib/${m}.js`)).toBe(true);
			expect(PLAYER_PRIMES.test(`C:\\r\\src\\lib\\${m.replace(/\//g, '\\')}.js`)).toBe(true);
			expect(PLAYER_PRIMES.test(`/r/src/lib/${m}X.js`)).toBe(false);
			expect(PLAYER_PRIMES.test(`/r/src/lib/${m}.svelte`)).toBe(false);
			expect(PLAYER_PRIMES.test(`/r/src/modules/${m}.js`)).toBe(false);
		}
		// a nested prime is matched in its folder only (hdri/catalog, not a top-level catalog.js)
		expect(PLAYER_PRIMES.test('/r/src/lib/catalog.js')).toBe(false);
		expect(PLAYER_PRIMES.test('/r/src/lib/waterActions.js')).toBe(false);
	});

	it('runtimePrimesPattern (play-entry) matches exactly the prime chunk names + the VR controls\' boot share', () => {
		const re = runtimePrimesPattern();
		expect(alternation(re)).toEqual([...PLAYER_PRIME_CHUNKS, AFTER_BOOT_CHUNK].sort());
		expect(PLAYER_PRIME_CHUNKS).toEqual(PLAYER_PRIME_MODULES.map((m) => path.basename(m)));
		for (const c of [...PLAYER_PRIME_CHUNKS, AFTER_BOOT_CHUNK]) {
			expect(re.test(c)).toBe(true);
			expect(re.test(`${c}2`)).toBe(false);
			expect(re.test(`x${c}`)).toBe(false);
		}
		expect(re.test('addObjects|waterActions')).toBe(false);
	});

	it('e2e play-entry takes its RUNTIME_PRIMES from boot-chunk-groups.cjs (no list of its own)', () => {
		const src = fs.readFileSync(path.resolve(__dirname, '../e2e/play-entry.test.cjs'), 'utf8');
		const decls = src.split('\n').filter((l) => /\bRUNTIME_PRIMES\s*=/.test(l));
		expect(decls).toHaveLength(1);
		expect(decls[0]).toMatch(/require\(['"]\.\.\/\.\.\/scripts\/boot-chunk-groups\.cjs['"]\)\.runtimePrimesPattern\(\)/);
	});
});

// 20-file-diet (EDIT-10): tiny lazy leaves of ONE importer share one file
describe('classifyLazyLeaves', () => {
	const X = '/r/src/lib/hooks.js';
	const mod = (imports = [], dynamicImports = [], size = 300, isEntry = false) => ({ imports, dynamicImports, isEntry, size });
	const g = (extra) => ({ modules: new Map(Object.entries({ [X]: mod([], ['/r/src/a.js', '/r/src/b.js', '/r/src/c.js']), '/r/src/a.js': mod(), '/r/src/b.js': mod(), '/r/src/c.js': mod([], [], 9000), ...extra })) });
	it('groups the small single-importer siblings, not the big one', () => {
		const n = classifyLazyLeaves(g(), new Map());
		expect(n.get('/r/src/a.js')).toBe(n.get('/r/src/b.js'));
		expect(n.has('/r/src/c.js')).toBe(false);
		expect(n.has(X)).toBe(false);
	});
	it('leaves a lone leaf, a statically imported leaf and boot code alone', () => {
		expect(classifyLazyLeaves(g(), new Map([['/r/src/a.js', 'boot']])).size).toBe(0);
		expect(classifyLazyLeaves(g({ '/r/src/z.js': mod(['/r/src/b.js']) }), new Map()).has('/r/src/b.js')).toBe(false);
	});
	it('leaves of different modules of ONE boot group share a file; a lazy dependency or a non-free boot pull keeps one apart', () => {
		const A = '/r/src/lib/a.js';
		const B = '/r/src/lib/b.js';
		const boot = new Map([[A, 'three'], [B, 'three'], ['/r/src/lib/play.js', 'playonly'], ['/r/src/lib/ed.js', 'edonly']]);
		const sigs = new Map([[A, 'b2-4'], [B, 'b2-4'], ['/r/src/lib/play.js', 'b4'], ['/r/src/lib/ed.js', 'b2']]);
		const gr = {
			modules: new Map(Object.entries({
				[A]: mod([], ['/r/src/x.js', '/r/src/dep.js']),
				[B]: mod([], ['/r/src/y.js', '/r/src/z.js', '/r/src/w.js']),
				'/r/src/x.js': mod(['/r/src/lib/ed.js']),
				'/r/src/y.js': mod(['/r/src/lib/a.js']),
				'/r/src/z.js': mod(['/r/src/lib/play.js']),
				'/r/src/w.js': mod(['/r/src/lazyhelper.js']),
				'/r/src/lazyhelper.js': mod(),
				'/r/src/dep.js': mod(),
				'/r/src/lib/play.js': mod(),
				'/r/src/lib/ed.js': mod()
			}))
		};
		const n = classifyLazyLeaves(gr, boot, { sigs, maxLazyDeps: 0 });
		expect(n.get('/r/src/y.js')).toBe(n.get('/r/src/dep.js'));
		expect(n.get('/r/src/y.js')).toBeTruthy();
		expect(n.has('/r/src/w.js')).toBe(false); // a lazy static dependency rides its file: apart
		expect(n.has('/r/src/z.js')).toBe(false); // pulls a play-only group the editor page never booted
		expect(n.has('/r/src/x.js')).toBe(false); // pulls an editor-only group a player never booted
	});
	it('a leaf that leans on the vector check or acorn stays apart: they keep files of their own', () => {
		const graph = (/** @type {string} */ dep) => ({
			modules: new Map(Object.entries({
				'/r/src/a.js': mod([], ['/r/src/b.js', '/r/src/c.js', '/r/src/d.js']),
				'/r/src/b.js': mod([dep]),
				'/r/src/c.js': mod(),
				'/r/src/d.js': mod(),
				[dep]: mod()
			}))
		});
		const other = classifyLazyLeaves(graph('/r/src/lib/vector/other.js'), new Map(), { maxLazyDeps: 12 });
		expect(other.has('/r/src/b.js')).toBe(true); // counterfactual: an ordinary lazy dependency rides along
		for (const dep of ['/r/src/lib/vector/vectorCore.js', '/r/node_modules/acorn/dist/acorn.mjs']) {
			const n = classifyLazyLeaves(graph(dep), new Map(), { maxLazyDeps: 12 });
			expect(n.has('/r/src/b.js')).toBe(false);
			expect(n.get('/r/src/c.js')).toBe(n.get('/r/src/d.js'));
			expect(n.get('/r/src/c.js')).toBeTruthy();
		}
	});
	it('the vector check is never merged itself, as the leaf its gate loads', () => {
		const graph = (/** @type {string} */ leaf) => ({
			modules: new Map(Object.entries({ '/r/src/a.js': mod([], [leaf, '/r/src/c.js', '/r/src/d.js']), [leaf]: mod(), '/r/src/c.js': mod(), '/r/src/d.js': mod() }))
		});
		expect(classifyLazyLeaves(graph('/r/src/lib/vector/other.js'), new Map(), { maxLazyDeps: 12 }).has('/r/src/lib/vector/other.js')).toBe(true);
		const n = classifyLazyLeaves(graph('/r/src/lib/vector/vectorCore.js'), new Map(), { maxLazyDeps: 12 });
		expect(n.has('/r/src/lib/vector/vectorCore.js')).toBe(false);
		expect(n.get('/r/src/c.js')).toBeTruthy();
	});
	it('never takes ?raw, node_modules or an entry', () => {
		const q = { modules: new Map([[X, mod([], ['/r/src/a.js?raw', '/r/node_modules/p/i.js', '/r/src/e.js'])], ['/r/src/a.js?raw', mod()], ['/r/node_modules/p/i.js', mod()], ['/r/src/e.js', mod([], [], 300, true)]]) };
		expect(classifyLazyLeaves(q, new Map()).size).toBe(0);
	});
});
