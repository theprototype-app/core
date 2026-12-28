import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, runnerImport, type Plugin } from 'vite';
import { cspDirectives } from './csp.config.js';
import { trimChangelog } from './src/lib/changelogTrim.js';
import { BUILD_TARGET } from './browser-floor.config.js';
import pkg from './package.json';
// @ts-ignore -- no @types/node in this project (adding them shifts the svelte-check baseline)
import { execSync } from 'node:child_process';
// @ts-ignore -- same node-types caveat
import { writeFileSync, readFileSync, rmSync } from 'node:fs';
// @ts-ignore -- same node-types caveat
import { createRequire } from 'node:module';
// @ts-ignore -- same node-types caveat
import { fileURLToPath } from 'node:url';

// sk3: SvelteKit 3 reads its options from the sveltekit() plugin below (svelte.config.js is gone).
// 69 T3: a build ships a Content Security Policy (csp.config.js); `npm run dev` does not
// @ts-ignore -- same node-types caveat
const building = process.argv.includes('build');
// @ts-ignore -- same node-types caveat
const buildEnv = { ...loadEnv(process.env.MODE || 'production', process.cwd(), 'VITE_'), ...process.env };
const directives = building ? cspDirectives(buildEnv) : null;

// Version identity is baked at build time (V1): `npm version` in package.json is the
// single source of truth, the sha comes from the checkout. vite `define` reaches dev,
// build AND the static prerender, so there is no second code path to keep in sync.
// Read them through src/lib/version.js, never the globals directly.
function commitSha(): string {
	try {
		return String(execSync('git rev-parse --short HEAD')).trim() || 'unknown';
	} catch {
		return 'unknown';
	}
}

// fix-export-files: TP_BOOT_CHUNKS=0 builds the old split (an A/B lever, not a mode anyone ships)
// @ts-ignore -- same node-types caveat
const bootChunks = process.env.TP_BOOT_CHUNKS === '0' ? null : createRequire(import.meta.url)('./scripts/boot-chunk-groups.cjs').bootChunkGroups;
/** 102-boot-diet-2, boot-diet-2: the @threlte/extras parts the app never uses (PHANTOM_EDGES) */
const phantomImporter: (id: string) => boolean = createRequire(import.meta.url)('./scripts/boot-chunk-groups.cjs').phantomImporter;
const lazyLeafGroup = process.env.TP_BOOT_CHUNKS === '0' || process.env.TP_LAZY_LEAVES === '0' ? null : createRequire(import.meta.url)('./scripts/boot-chunk-groups.cjs').lazyLeafGroup;

// The guardThrelteXr transform plugin (Cardboard/gaze `stores[handedness]` crash in
// @threlte/xr 1.0.0-next.15) was DELETED with the 1.6 stable upgrade: the package's
// input handling was rewritten (setupInputSources keyed map) and the unguarded
// handedness indexing no longer exists anywhere in the dist.

// 54i (fix-batch-3 a): guardThrelteXr is BACK for a different crash — @threlte/xr 1.6's headset
// (and hit-test) task reads `xr.getFrame().getViewerPose(...)` with no null check, and three's
// getFrame() is null outside an XR animation frame (Quest error report: "Cannot read properties of
// null (reading 'getViewerPose')" after the session ended). The rewrite lives in
// scripts/guard-threlte-xr.cjs (unit-tested against the real dist file); @threlte/xr is served as
// SOURCE (optimizeDeps.exclude) so the transform reaches it in dev as well as the build.
// 102 M2: three's USDZExporter imports zipSync from three's OWN vendored fflate
// (examples/jsm/libs/fflate.module.js), a module the boot chunk already holds a sliver of (a
// boot loader uses its inflate). A lazy chunk's static import of more of it grows that shared
// boot chunk (measured +3.3 KB gz on both pages). npm `fflate` (the same library, one minor
// apart) already carries zipSync for the app's own lazy zip writers, so the exporter is pointed
// there: the export stays lazy and the boot is unchanged.
function usdzUsesAppFflate(): Plugin {
	return {
		name: 'usdz-uses-app-fflate',
		enforce: 'pre',
		async resolveId(source, importer) {
			if (!importer || !/[\\/]USDZExporter\.js$/.test(importer) || !/libs[\\/]fflate\.module\.js$/.test(source)) return null;
			return this.resolve('fflate', importer, { skipSelf: true });
		}
	};
}

function guardThrelteXr(): Plugin {
	const { guardThrelteXrSource } = createRequire(import.meta.url)('./scripts/guard-threlte-xr.cjs');
	return {
		name: 'tp:guard-threlte-xr',
		enforce: 'pre',
		transform(code: string, id: string) {
			const res = guardThrelteXrSource(code, id);
			if (!res) return null;
			for (const m of res.missing) console.warn('[guard-threlte-xr] anchor not found in ' + id + ': ' + m);
			return res.code === code ? null : { code: res.code, map: null };
		}
	};
}

// 54i (fix-batch-3 aa): ONE retry for a lazy chunk that failed to load, spliced into vite's preload
// helper (every lazy import goes through it). The splice + why: scripts/import-retry.cjs; the retry
// and the "A new version is ready" notice: src/lib/chunkReload.js.
function importRetry(): Plugin {
	const { addImportRetry } = createRequire(import.meta.url)('./scripts/import-retry.cjs');
	return {
		name: 'tp:import-retry',
		apply: 'build',
		transform(code: string, id: string) {
			const res = addImportRetry(code, id);
			if (!res) return null;
			if (!res.matched) console.warn('[import-retry] anchor not found in vite\'s preload helper — lazy chunks will not be retried');
			return res.matched ? { code: res.code, map: null } : null;
		}
	};
}

// 1.89.1 (owner report, 1 Dec 2026): "Cannot set properties of undefined (setting 'scroll')". SvelteKit's router
// can arrive, by a Back, on a history entry it has no note of (a tab restored without its session storage, with one
// of our shallow marker entries on top) and then throws at every later Back and every tab hide. One line of the
// router makes the note on demand. The why, the anchor and when to remove it: scripts/kit-history-entry.cjs.
function healKitHistoryEntry(): Plugin {
	// a build stops when the router no longer has the line (a kit bump must not drop the fix silently); dev warns
	return createRequire(import.meta.url)('./scripts/kit-history-entry.cjs').kitHistoryEntryPlugin();
}

// SH0 COSTING PROBE — @shaderfrog/core 3.2.0 drops the ARRAY DIMENSION when it
// re-emits a varying. `dedupeQualifiedStatements` (graph/shader-sections.js) rebuilds
// every in/out statement from a TEMPLATE STRING using only the type token and bare
// identifier names that `extractDeclarationNameAndType` returns — each declarator's
// `quantifier` is structurally discarded. So three's
// `varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ]` comes back as
// `out vec4 vDirectionalShadowCoord;`, and `vDirectionalShadowCoord[0] = mat4 * vec4`
// then assigns a vec4 to a float -> the VERTEX shader never links and the mesh is
// invisible whenever shadows are on. Uniforms are unaffected because dedupeUniforms
// manipulates AST nodes instead of re-printing them.
// The declarators carry `quantifier: ArraySpecifierNode[]` and `generate` is already
// imported in that module, so appending the generated quantifier to each name is
// enough — mixing `out vec4 a, b[2];` in one list is valid GLSL.
function fixShaderfrogArrayVaryings(): Plugin {
	const TARGET = 'shader-sections.js';
	const FROM =
		'var _b = extractDeclarationNameAndType(stmt), type = _b.type, names = _b.names;';
	const TO =
		'var _b = extractDeclarationNameAndType(stmt), type = _b.type, names = ' +
		'(stmt.declaration.declarations || []).map(function (d) { return ' +
		'd.identifier.identifier + (d.quantifier && d.quantifier.length ? generate(d.quantifier) : ""); });';
	return {
		name: 'fix-shaderfrog-array-varyings',
		enforce: 'pre',
		transform(code, id) {
			if (!id.includes('@shaderfrog') || !id.includes(TARGET)) return null;
			if (!code.includes(FROM)) {
				// fail LOUDLY on a version bump rather than silently shipping the bug
				console.warn('[fix-shaderfrog-array-varyings] anchor not found in ' + id);
				return null;
			}
			return { code: code.replace(FROM, TO), map: null };
		}
	};
}

// 53 (A1 + A5) — the accessibility CSS transform: every CSS px length becomes
// `calc(Npx * var(--ui-scale, 1))` and every `@media (prefers-reduced-motion)` block is re-keyed onto
// <html data-motion> (the why and the exceptions are in scripts/a11y-css.cjs). `enforce: 'pre'` +
// listed AFTER tailwindcss() so it runs on Tailwind's GENERATED output too (same-enforce plugins run
// in list order); the filter is Tailwind's own (plain .css files and svelte's `&lang.css` component
// styles), minus ?raw / ?url.
/** DOCS-24 (2.0): the app's lazy changelog chunk (`CHANGELOG.md?raw`, src/lib/changelogText.js) is trimmed to the 2.x
 * line plus a link to the full history; the repo file stays whole. */
function shippedChangelog(): Plugin {
	return {
		name: 'shipped-changelog',
		enforce: 'pre',
		transform(code, id) {
			if (!/\/CHANGELOG\.md\?raw$/.test(id)) return null;
			const m = /^export default ("[\s\S]*");?\s*$/.exec(code);
			if (!m) return null;
			return { code: 'export default ' + JSON.stringify(trimChangelog(JSON.parse(m[1]))) + ';', map: null };
		}
	};
}

function a11yCss(): Plugin {
	const { transformA11yCss } = createRequire(import.meta.url)('./scripts/a11y-css.cjs');
	return {
		name: 'tp:a11y-css',
		enforce: 'pre',
		transform: {
			filter: { id: { include: [/\.css(?:\?.*)?$/, /&lang\.css/], exclude: [/[?&](?:raw|url)\b/, /\/\.vite\//] } },
			handler(code: string) {
				const next = transformA11yCss(code);
				return next === code ? null : { code: next, map: null };
			}
		}
	};
}

// Dev-only CORS relay for generated-asset CDNs (mirror of the peerjs box's /proxy
// route — infra repo server.js): Meshy's assets.meshy.ai serves finished GLBs with
// no Access-Control-Allow-Origin, so the browser can't fetch them directly. In dev
// the meshy adapter prefers this same-origin /proxy (meshy.js assetProxyFor), which
// keeps local development working with NO deployed proxy / EC2 dependency. Same
// hardening: https-only, host allowlist, redirects refused, size cap.
function devAssetProxy(): Plugin {
	const HOSTS = ['assets.meshy.ai'];
	const MAX_BYTES = 256 * 1048576;
	return {
		name: 'dev-asset-proxy',
		configureServer(server) {
			// req/res as any: the svelte-check project has no node types for the config
			server.middlewares.use('/proxy', async (req: any, res: any) => {
				const fail = (status: number, msg: string) => {
					res.statusCode = status;
					res.end(msg);
				};
				let target: URL;
				try {
					target = new URL(new URL(req.url || '', 'http://x').searchParams.get('url') || '');
				} catch {
					return fail(400, 'bad url');
				}
				if (target.protocol !== 'https:' || !HOSTS.includes(target.hostname)) {
					return fail(403, 'host not allowed');
				}
				try {
					const upstream = await fetch(target, { redirect: 'error' });
					if (!upstream.ok) return fail(502, 'upstream ' + upstream.status);
					const bytes = new Uint8Array(await upstream.arrayBuffer());
					if (bytes.byteLength > MAX_BYTES) return fail(413, 'too large');
					res.statusCode = 200;
					res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
					res.setHeader('Content-Length', String(bytes.byteLength));
					res.setHeader('Cache-Control', 'no-store');
					res.end(bytes);
				} catch {
					fail(502, 'proxy fetch failed');
				}
			});
		}
	};
}

// V8: emit static/version.json at build start so the deployed site can answer
// "is there a newer build?" (updateCheck.js polls it; adapter-static copies
// everything in static/ into the output). Written in dev too — harmless, the
// poll is skipped under IS_DEV. The file is gitignored (build artifact).
function emitVersionJson(): Plugin {
	return {
		name: 'emit-version-json',
		buildStart() {
			try {
				writeFileSync('static/version.json', JSON.stringify({ version: pkg.version, sha: commitSha() }));
			} catch {
				/* read-only checkout — the update check just stays silent */
			}
		}
	};
}

// 48 F3: THE THIRD-PARTY LICENCE NOTICES PAGE (scripts/third-party-notices.cjs). Dev writes it into static/
// (gitignored, the version.json way) so the dev server serves it; a BUILD emits it into the client output from the
// lockfile + src's imports AND every package a client chunk really contains — a shipped library can never be
// missing from it. Settings ▸ About links to it; an export carries it with the rest of build/.
function thirdPartyNotices(): Plugin {
	const notices = createRequire(import.meta.url)('./scripts/third-party-notices.cjs');
	let isBuild = false;
	return {
		name: 'third-party-notices',
		configResolved(config) {
			isBuild = config.command === 'build';
			// a dev run's copy in static/ would collide with the emitted one
			if (isBuild) for (const f of ['html', 'json', 'txt']) rmSync('static/third-party-notices.' + f, { force: true });
		},
		buildStart() {
			if (isBuild) return;
			try {
				notices.writeNotices('static', { version: pkg.version });
			} catch (e) {
				console.warn('third-party notices: not written —', (e as Error)?.message);
			}
		},
		generateBundle(_opts, bundle) {
			const env = (this as any).environment;
			if (!isBuild || (env && env.config?.consumer !== 'client')) return;
			const extra = new Set<string>();
			for (const out of Object.values(bundle) as any[]) {
				if (out.type !== 'chunk') continue;
				for (const id of out.moduleIds ?? Object.keys(out.modules ?? {})) {
					const m = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(String(id).replace(/\\/g, '/'));
					if (m) extra.add(m[1]);
				}
			}
			const list = notices.collectNotices({ extra });
			this.emitFile({ type: 'asset', fileName: 'third-party-notices.html', source: notices.renderHtml(list, { version: pkg.version }) });
			// 109 row 3: the plain-text copy an export's LICENSES.txt carries (export-manifest leaves the file itself out)
			this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: notices.renderText(list, { version: pkg.version }) });
			this.emitFile({ type: 'asset', fileName: 'third-party-notices.json', source: JSON.stringify(list.map(({ text, ...rest }: any) => ({ ...rest, hasText: !!text }))) });
		}
	};
}

/**
 * 2.0 N1 — A NODE TYPE MISSING A HALF FAILS THE BUILD. The core node definitions
 * (src/lib/nodes/families) each carry their palette spec, sockets, card key and value; this loads
 * the registry in node (vite's module runner, so extensionless imports resolve as in the app) and
 * stops the build on the first `coreRegistryErrors()` line. Once per build (SvelteKit builds twice).
 */
function nodeRegistryCheck(): Plugin {
	let checked = false;
	return {
		name: 'node-registry-check',
		apply: 'build',
		async buildStart() {
			if (checked) return;
			checked = true;
			const { module } = await runnerImport<{ coreRegistryErrors: () => string[] }>('./src/lib/nodes/index.js', {
				configFile: false,
				logLevel: 'silent'
			});
			const errors = module.coreRegistryErrors();
			if (errors.length) this.error('node registry: a definition is incomplete\n  ' + errors.join('\n  '));
		}
	};
}

export default defineConfig({
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
		__COMMIT_SHA__: JSON.stringify(commitSha())
	},
	// tailwind 4 runs as a vite plugin since vite 8: the old @tailwindcss/postcss route
	// broke because vite 8's internal postcss-import resolves `@import 'tailwindcss'`
	// as a file before the postcss plugin can claim it (build-time ENOENT).
	plugins: [
			fixShaderfrogArrayVaryings(),
			guardThrelteXr(), // 54i: null XR frame guard (see the function)
			usdzUsesAppFflate(), // 102 M2: keeps the USDZ export's zip out of the boot (see the function)
			importRetry(), // 54i aa: one retry for a failed lazy chunk (see the function)
			createRequire(import.meta.url)('./scripts/smaa-area.cjs').smaaAreaPlugin(), // boot-diet: SMAA's lookup picture loads with the first SMAA
			createRequire(import.meta.url)('./scripts/glsl-comments.cjs').glslCommentsPlugin(), // boot-diet: shader comments do not ship
			healKitHistoryEntry(), // 1.89.1: the router's missing history note (see the function)
			tailwindcss(),
			a11yCss(), // 53 A1/A5: after tailwindcss() — see the function
			devAssetProxy(),
			shippedChangelog(), // DOCS-24: the What's new chunk carries the 2.x line only (see the function)
			emitVersionJson(),
			thirdPartyNotices(),
			nodeRegistryCheck(), // 2.0 N1: a node type missing a half fails the build
			sveltekit({
				preprocess: vitePreprocess(),
				adapter: adapter(),
				// sk3: SvelteKit 3 polls /_app/version.json hourly by default and flips `updated.current`. The
				// "New version … — Reload" prompt already exists (V8, src/lib/updateCheck.js: our own
				// version.json every 15 min + on focus, with the release number and the content-stale mark),
				// so the kit poll would be a second timer nobody reads. Off. (Kit 3 still checks once on each
				// focus / visibility change; that cannot be configured and fails silently offline.)
				version: { pollInterval: 0 },
				// hash mode: the pages are prerendered, so the policy goes into each page's <meta> with the
				// hash of SvelteKit's own inline boot script
				...(directives ? { csp: { mode: 'hash' as const, directives } } : {})
			})
		],
	// sk3: `$lib` is OUR alias now (SvelteKit 3 stopped generating it and moved to `#lib` subpath
	// imports). The same mapping is in tsconfig.json `paths` (svelte-check) and vitest.config.ts.
	resolve: {
		alias: { $lib: fileURLToPath(new URL('./src/lib', import.meta.url)) }
	},
		// the transform above only reaches @shaderfrog/core if it is served as SOURCE:
		// vite pre-bundles deps with esbuild, which a Rollup-style transform hook never
		// sees (the guardThrelteXr lesson).
		optimizeDeps: {
			// 46: ktx2-encoder fetches its Basis wasm from `new URL('../basis/…', import.meta.url)`, which a
			// pre-bundle would move away from the wasm — so it is served as source
			// 54i: @threlte/xr as source too, so guardThrelteXr reaches it in dev
			exclude: ['@shaderfrog/core', 'ktx2-encoder', '@threlte/xr'],
			// ...but excluding it stops vite pre-bundling its CJS dep too, and
			// `import groupBy from 'lodash.groupby'` then has no default export. Pre-bundle
			// that one explicitly so the interop wrapper still exists.
			// 26-F: the decimation Worker's simplifier is only reached from inside the Worker,
			// so dev discovered it on the FIRST reduction and reloaded the page mid-import
			// ("optimized dependencies changed. reloading") — losing whatever was unsaved.
			// Pre-bundle it up front so the first reduction is as quiet as the rest.
			// 36: the code editor's read-only + highlight extensions are separate bare imports
			// (CodeEditor.svelte); discovered on first use they reloaded the page the same way
			// 46: the optimizer Worker's dependencies, for the same reason as the simplifier above — the
			// first optimize (an import, a Quest export) discovered them and reloaded the page mid-export
			// 46-media H1: libheif's loader is CJS reached only from inside the HEIC worker — the same rule
			// 50 Y1: the shared-text chunk (yjs + its CodeMirror binding) loads with the first code tab
			// opened — discovered then, it would reload the page with the tab half-bound
			// 69: the script engine loads with the first scene that carries code — the same reload, with
			// the scene that was just opened gone (its wasm comes in by ?url, so pre-bundling is safe)
			// 68 V9 (from 65 M4): mediabunny + gifenc are reached only by the video export's lazy import — the same rule
			// 102-splats: the splat renderer (Spark) is reached only by the first splat's lazy import — the same rule
			include: ['quickjs-emscripten-core', '@jitl/quickjs-wasmfile-release-sync', 'lodash.groupby', 'meshoptimizer/simplifier', '@codemirror/state', '@codemirror/language', '@lezer/highlight', 'meshoptimizer', '@gltf-transform/core', '@gltf-transform/extensions', '@gltf-transform/functions', 'ktx-parse', 'libheif-js/libheif-wasm/libheif.js', 'yjs', 'y-protocols/awareness', 'y-codemirror.next', 'mediabunny', 'gifenc', '@sparkjsdev/spark']
		},
	// dev https via the repo's local certs (vite-plugin-mkcert stayed on vite<=5;
	// certs/ was already how CI-less https worked before mkcert)
	server: {
		https: (() => {
			try {
				return { cert: readFileSync('certs/localhost.crt'), key: readFileSync('certs/localhost.key') };
			} catch {
				return undefined;
			}
		})()
	},
	ssr: {
		// sk3: cookie too — SvelteKit 3 needs cookie 2 (its own nested copy) but the root node_modules/cookie is
		// express's 0.7 (the `peer` dev server); left external, the prerender imported 0.7 and died on parseCookie
		noExternal: ['three', 'cookie']
	},
	// 94 SP3: `TP_SOURCEMAP=1 npm run build` maps every chunk back to its sources, so
	// `node scripts/boot-size.cjs --sources <page>` can say WHICH modules a page's boot carries
	build: {
		// mac-browser-floor: the floor is written down once (browser-floor.config.js). These are vite 8's own
		// `baseline-widely-available` values, pinned so a vite upgrade cannot move the floor silently;
		// postbuild's check-browser-floor.cjs fails the build when a shipped file needs newer syntax.
		target: BUILD_TARGET,
		// @ts-ignore -- no @types/node in this project (see the top of this file)
		sourcemap: typeof process !== 'undefined' && process.env.TP_SOURCEMAP === '1',
		// 100 C1: `three` and `three/webgpu` (the Cinematic view's lazy chunk) both import three.core.js;
		// left alone, the bundler splits that core into a chunk of its own, and the boot then fetches two
		// chunks where it fetched one (+3 KB gzip of chunk overhead for every page). One group keeps the
		// boot's three exactly as it was; the lazy WebGPU chunk imports its core from there.
		// sk3-int: `codeSplitting`, not the deprecated `advancedChunks` alias -- SvelteKit 3 sets
		// output.codeSplitting itself (its manifest group), which silently drops an advancedChunks group;
		// Vite's config merge concatenates both group lists.
		rolldownOptions: {
			// 102-boot-diet-2: @threlte/extras declares no `sideEffects`, so its barrel kept the UNUSED `useKtx2` hook
			// and, through it, KTX2Loader + zstddec (~21 KB gz) on the boot of both pages. The app never calls useKtx2;
			// gltfLoader.js imports KTX2Loader on demand. The same holds for the unused <Environment> (EXRLoader, HDRLoader)
			// and <TransformControls>. Only the PHANTOM_EDGES importers are marked side-effect free: `undefined`
			// leaves every other module to the default (package.json) rule.
			treeshake: {
				moduleSideEffects: (id: string) => (phantomImporter(id) ? false : undefined)
			},
			output: {
				codeSplitting: {
					groups: [
						{ name: 'three.module', priority: 100000, test: /[\\/]node_modules[\\/]three[\\/]build[\\/]three\.(core|module)\.js$/ },
						// 193-budget-diet: SvelteKit's runtime imports devalue, so the kit page boots whatever chunk holds it. The boot
						// groups never take kit code, but a member that imports devalue (shallowHistory) pulled it into its group, so the
						// kit page fetched that whole group. Its own file keeps the kit page's boot to devalue alone (as it was).
						{ name: 'devalue', priority: 99999, test: /[\\/]node_modules[\\/]devalue[\\/]/ },
						// fix-export-files: boot code regrouped by WHEN it runs on each page (scripts/boot-chunk-groups.cjs)
						// — ~1050 -> ~590 build files (an export copies them all and itch.io caps a zip at 1,000),
						// no page's boot changes; three keeps its own group above all of them
						...(bootChunks ? bootChunks() : []),
						// 20-file-diet (EDIT-10): the tiny lazy leaves one module loads ride ONE file per importer (classifyLazyLeaves); lowest group
						...(lazyLeafGroup ? [lazyLeafGroup()] : []),
						// 107b-int-2 (export 901 -> 900, claude:9's 26 Nov ruling: a codeSplitting group first): the Node editor's
						// Tidy layout and Convert to code, both lazy and both reached by the Node editor and update_flow_nodes
						// (107b-nodes made graphLayout a file of its own), ride ONE lazy file. Below every boot group.
						{ name: 'node-editor-tools', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](graphLayout|convertToCode)\.js$/ },
						// boot-diet-191 (files: group, never add): what only the Reference images window loads (the gizmo, the edit
						// maths, the view pose) rides ONE lazy file, fetched on the window's first open or drop menu (plain JS only:
						// a .svelte file's recursion takes the Svelte runtime, which no boot group holds, and the group lands on boot);
						// the scripts guest's sources ride the QuickJS core's file, which engine.js loads at the same moment
						{ name: 'underlay-edit', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](underlayGizmo|underlayEdit|underlayPose)\.js$/ },
						// boot-diet-195 (files: group, never add): the Timeline's player, its evaluation half (sequenceEval) and its sequence
						// sync (a peer's document merged, undo as a delta) left both boots (sequenceBoot is their door); they load together with the scene's first
						// sequence (flowRuntime primes the player after boot for the Play Sequence node). ONE lazy file. Plain JS only.
						// BEFORE 'video-desk': both use sequenceEval, the first group listed keeps it, and the player is fetched as every page starts.
						{ name: 'sequence-run', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](sequencePlayer|sequenceSync|sequenceMergeJoin|sequenceEval)\.js$/ },
						// 77-video-diet (files: group, never add): the video desk's lazy plain-JS code -- the cut runtime and its clip
						// media/import, caption jobs + subtitle formats + burn-in, the live-caption capture -- rides ONE lazy file, fetched
						// the first time a cut plays, a caption job runs or a clip is imported (10 files -> 1). Plain JS only, as above.
						// boot-diet-195: + the film look's per-frame code (post/filmLookFrame), off both boots, same file
						{ name: 'video-desk', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](cut[\\/](cutRuntime|clipMedia|clipImport|mbDecode|testClips|mixCore)|cutCore|captionJobs|subtitleFormat|captionBurn|liveCaptionCapture|recording[\\/]exportAudioCore|post[\\/](filmLookFrame|filmLookMath))\.js$/ },
						// boot-diet-196 (files: group, never add): plain-JS halves that left both boots and load on first use -- the field
						// clipboard's text forms (a field's first hover / press / menu), the glTF look-animation writer (the first glTF
						// export), the recorder's sizes / camera paths / container (a recording or video export starts), the Profiler's saved
						// recordings (the first one saved or listed) and the bake
						// budget / signatures (a bake runs or a baked scene applies). Small, so ONE lazy file (5 files -> 1).
						// first-use-chunk: ONLY what nothing imports statically. recordingCore and bakeRecordCore used to ride here too, but the
						// recording, video, moment and bake files import them STATICALLY, so a bake applied or a recording opened (and every
						// test page, whose debug rows preload the bake files) fetched the field clipboard, the Profiler store and the look
						// writer with them, and a load of this file could never fail on its own.
						// + the wind (wind/windField.js needWind is its door): the runtime, scattered plants in it, Wind Sway and Flowing Water.
						{ name: 'first-use', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](fieldClipboard|perf[\\/]perfStore|gltfLookExport|gltfLookPointers|wind[\\/](windRuntime|windCore|windPresets|scatterWind)|motion[\\/](swayNodes|swayCore))\.js$/ },
						// play-boot-room (files: group, never add): VR game input left both boots (Scene starts it when the VR controls load).
						// It and the small VR game-surface files only it and a few lazy VR / HUD files import ride ONE lazy file, not five.
						{ name: 'vr-game-input', priority: 50, test: /[\\/]src[\\/]lib[\\/](vr[\\/](vrGameInput|vrGamePanel|vrRecIndicator)|hudCanvasDraw|shellVrRows)\.js$/ },
						// first-use-chunk (files: group, never add): the recorder's sizes / paths and the bake budget / signatures, with the
						// two small files that are imported only beside them (videoExportCore: recording + moment export; bakeScene: a bake
						// applied or run). ONE lazy file where there were three; fetched by the recording, moment and bake files only.
						{ name: 'record-bake', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](recording[\\/](recordingCore|videoExportCore)|bake[\\/](bakeRecordCore|bakeScene))\.js$/ },
						// build-files-room (files: group, never add): the Code window's kit sources (codeOpen.js globs lib/kit/*.js?raw and loads
						// them all together on a kit scene's first open), 17 raw-text files of 0.2-2 KB gz each, ride ONE lazy file.
						{ name: 'kit-sources', priority: 50, test: /[\\/]src[\\/]lib[\\/]kit[\\/][^\\/]+\.js\?raw$/ },
						// cloth, ropes and breaking (softbody/softProps.js loadSoft is the door; softProps itself is boot code), the shapes of scattered
						// things and "Show colliders" (files: group, never add): ONE lazy file, all of it about shapes in the physics world. NOT
						// in the engine's file: the Inspector's Cloth section and the AI's settings import from here and must not fetch the
						// engine. NOT in first-use: they do so statically.
						{ name: 'soft-run', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](softbody[\\/](?!softProps\.js)[a-zA-Z]+|breaking[\\/][a-zA-Z]+|scatterColliders|colliderHelpers)\.js$/ },
						// scene effects (files: group, never add): rain, wet surfaces, deep relief, the storm, the layered fog and long hair (later fur)
						// ride ONE lazy file, fetched with the first of them a scene uses. Another scene effect adds its lazy plain-JS files here.
						// Never what the boot holds (rainCore, wetGate, stormHook, stormState), and plain JS only, as above. The records and the actions that
						// write them, which the agent's fields and the Inspector import, are the small file beside it (with
						// hudArrange, a small helper of the AI tools too: no file more).
						// The write path of water (waterActions) has a file of its own: every page, play too, fetches it as it starts (addObjects,
						// sdk/refs), and in coat-record it brought all the records along. boot-frame.cjs counts what a start fetches.
						{ name: 'water-actions', priority: 52, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/]water[\\/]waterActions\.js$/ },
						{ name: 'coat-record', priority: 51, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](hair[\\/](hairCore|hairActions)|fur[\\/](furCore|furActions)|weather[\\/](rainMath|rainPresets|wetActions)|storm[\\/]stormPresets|hudArrange)\.js$/ },
						// what the Cinematic view is doing, a small store the fur reads and so do photo mode, the shadow levels, the preview and
						// more: a file of its own (as before the fur read it), or each of them fetches all of scene-effects to reach it.
						{ name: 'cinematic-store', priority: 52, test: /[\\/]src[\\/]lib[\\/]cinematic[\\/]cinematicStore\.js$/ },
						{ name: 'scene-effects', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](fogShader|storm[\\/](stormRuntime|thunder)|weather[\\/](wetRuntime|wetMirror|wetShader|wetSources|rainFall)|hair[\\/](hairRuntime|hairStrands|hairShader|strandsCore)|fur[\\/](furRuntime|furShader|coatCore)|relief[\\/](reliefRuntime|reliefShader))\.js$/ },
						// landscape-look (files: group, never add): natural rivers with their spray, mist banks and light beams, and the AI's river tool
						// (it reads the same numbers, and a river it makes is drawn at once). ONE lazy file, not five. NOT in scene-effects: rain,
						// fur and hair must not come along with a river. Doors: sim/flowPaths.js, air/airGate.js, ai/worldTools.js.
						{ name: 'landscape-look', priority: 50, includeDependenciesRecursively: true, test: /[\\/]src[\\/]lib[\\/](air[\\/](airLook|airCore)|sim[\\/](flowWaterLook|flowWaterCore)|ai[\\/]riverTool)\.js$/ },
						// boot-diet (files: group, never add): 20 tiny editor-only modules of 0.3-3 KB, one lazy file (scripts/editor-bits.cjs has the rules)
						{ name: 'editor-bits', priority: 50, includeDependenciesRecursively: true, test: createRequire(import.meta.url)('./scripts/editor-bits.cjs').EDITOR_BITS_TEST },
						// build-files-room (files: group, never add): small lazy modules of one feature ride one file (scripts/lazy-bits.cjs has the rules)
						...createRequire(import.meta.url)('./scripts/lazy-bits.cjs').lazyBitsGroups(),
						{ name: 'sandbox-engine', priority: 50, includeDependenciesRecursively: true, test: /([\\/]node_modules[\\/]quickjs-emscripten-core[\\/]|[\\/]src[\\/]lib[\\/]sandbox[\\/]guest(Sources|Math|Rig)\.js$)/ }
					]
				}
			}
		}
	}
});
