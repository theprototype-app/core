// Author the bundled seed templates (static/templates/) and the content for the
// theprototype-app/scenes repo from a REAL app: each template is built from
// primitives in the live scene, exported through the actual .tpscene path
// (buildSessionPayload + exportSessionZip), and gets a fitted offscreen thumbnail
// (the sessions.js renderSceneThumbnail approach at 480x270).
//
//   npx vite dev --port 5174
//   APP_URL=http://localhost:5174/ node scripts/author-templates.cjs [--out <scenes-repo-dir>]
//   (34 B3: every scene is scene-linted before anything is written; --no-lint skips it)
//
// A def may be kind:'template' | 'example' | 'game'. A GAME carries the scene data a
// playable scene needs on top of its objects — flow `graphs`, an `env` preset,
// `gravity`, `hud`, `post`, `shaders` — plus the `modules` it needs and its `tags`.
// Games are written under games/ and are NEVER part of the bundled seed: a game needs a
// module download anyway, so a bundled offline game would be a broken promise.
//
// A game def may name `installModules: ['<id>']`, in which case the script installs
// those zips from the sibling theprototype.app-modules checkout BEFORE building the
// scene and runs `generate` (a command or an api action) so the thumbnail shows the
// game rather than a grey box.
//
// Without --out only static/templates/ is (re)written, with TEMPLATE kinds only
// (examples are curated remote content by definition — the bundled fallback keeps
// examples: []). With --out the full templates/ + examples/ tree and a
// repo-relative index.json are written for the scenes repo working copy.
//
// 28-G: a def may also be kind:'contest'. A CONTEST is a starter scene plus the text a
// contest page reads: it is written under contests/<slug>/ (scene.tpscene + thumb.webp +
// contest.json, from `def.contest`) and listed in a `contests` array of the --out
// index.json — optional exactly like `games`, and only written when a contest def ran.
// Never part of the bundled seed. The two starters needed more than four primitives, so
// the object vocabulary grew, all ADDITIVE (every earlier def builds byte-identically):
//   {type:'torus'} · {type:'light', kind:'point'} · {type:'empty'} · {type:'camera', pos,
//   lookAt, fov} (the app's own /create Camera marker) · {type:'spline', points} ·
//   {type:'group', children} · {type:'mirror', of, opacity, prefix} (a named group's
//   objects reflected across x = 0) · `shadow:false` on any object · def-level
//   `animations` (authored clips keyed by object NAME) · `music` {url|file, sha256, name}
//   (the track lands in the Explorer and the scene's music slot; `'$music'` in node data
//   becomes its content hash, so a Sound node can play the same bytes) · `view` (the
//   editor camera the file opens on) · `thumb.camera` (render the card through a named
//   camera object). A def with `music` exports WITH assets, so the bytes ride the .tpscene.
//
// ==== THE DEF SCHEMA (30 author-kit) — every field, one line each ======================
// Colours are 0xRRGGBB numbers or '#rrggbb' strings; positions/rotations are [x, y, z]
// (rotation in radians, Euler XYZ); lengths in metres. Every field is OPTIONAL unless marked *;
// an absent field is the old behaviour, so a def only states what it means to change.
//
// DEF (the file / the card):
//   kind*            'template' | 'example' | 'game' | 'contest' — decides the folder + index section
//   seed             false keeps a template out of the bundled offline seed (30c: kit levels need the pack CDN)
//   remote           false keeps a template OUT of --out (33: a seed-only greybox whose online twin is a kit level)
//   slug* title* description   identity + card text; author, license ('CC0-1.0'), tags []
//   modules          [{id, version}] — the card's module list (games only; must match installModules)
//   installModules   ['<id>'] — zips installed from MODULES_REPO before the build (the game shows)
//   generate         a /command, {menu, moduleId?, waitMs?}, {recipe, on, waitMs?} (78 F27: a starter recipe on
//                    the object named `on`), {path: {name, points, closed, mode?, speed?}} (61: 78's createPath),
//                    {tool, on, args} (61: an agent tool on the object `on`; '$<name>' args = that object's
//                    uuid), or a list of them — run after the build
//   generateWaitMs   default wait after each generate step (2500)
//   agentSteps       [async (tool, ctx) => {}] — the scene is built through the app's agent tools
//                    (tool(name, args) = executeAiTool) before anything else in the def is applied, so
//                    it holds exactly what an agent or the connector makes. `objects` is then []
//   layout           [{kind, index?, pos, yaw?}] — place generated devices by userData.device.kind
//   objects*         the scene: OBJECTS below
//   env              '<preset>' | {preset, exposure} | a CUSTOM sky (ENV below)
//   gravity          number (m/s², negative = down) · physics — a scenePhysics block, merged
//   post             a scenePost document (effects: AO, tone mapping, bloom, SMAA, ...)
//   graphs           {'scene' | <object name>: {nodes, edges}} — node data strings naming a def
//                    object become its uuid (not label/format/text/placeholder/name); '$music' and
//                    '$sound:<key>' become content hashes
//                    Nodes come from graphBuilder() (templates/_builders.cjs): N a built-in core node,
//                    L a standard-library node by its id ({type: 'script', data: {use: 'std/math', params,
//                    values, sockets?}}: imported and pinned when the scene is authored, the module text
//                    embedded once in the file's nodeLibrary), C the scene's own node({...}) code node,
//                    B a behaviour. One of the six old value types left in a def is converted (CONV-01)
//   graphTidy        36 F11: 'layout' (rebuild Main left -> right) | 'repair' (keep it, move only what
//                    overlaps or sits on a wire) — the node editor's own Tidy, run on the cards as DRAWN
//                    (the editor is opened for the measurement and closed again before the save)
//   hud              a hudDocs map · shaders {'scene' | <object name>: shader graph document}
//   animations       {<object name>: an authored animation set (clips of tracks of keys)}
//   music            {url | file, sha256, name, volume?} — the scene's background track (+ Explorer)
//   sounds           [{key, url | file, sha256, name}] — one-shot assets for Sound nodes
//   view             {pos, target} — the editor camera the file opens on (also the card's camera)
//   thumb            {camera?: <camera object name>, sceneGroups?: ['<scene-root group>'], dress?: [objects]
//                     (card-only objects: built for the picture, never written into the file),
//                     toneMapping?: 'agx'|'aces'|'neutral'|'reinhard'|'cineon'|'linear'|'none'}
//   contest          (kind contest) {brief, rules, durationDays, opensAfterDays, judging, credits}
//
// OBJECTS — {type*, name*, pos?, rot?, ...}:
//   box              size [w, h, d]; bevel (radius → a ROUNDED box, baked), bevelSegments (3)
//   sphere           r                  · cylinder  r (top), r2 (bottom, = r), h
//   cone             r, h               · torus     r, tube (r × 0.2)
//   capsule          r, h (the straight part; `length` alias)
//   plane            size [w, h] — faces +Z (rot [-π/2, 0, 0] to lie flat)
//   ring             r (outer), inner (r × 0.5) — a flat annulus facing +Z
//   icosahedron / dodecahedron   r, detail (0)
//   block            shape 'Wedge' | 'Arch' | 'Corner' (an L) | 'Stairs', args [w, h, d(, steps)] — the
//                    app's building blocks (`/create Wedge 2 1 2`), bottom-anchored (origin on the floor).
//                    A hull collider fits a wedge; give an arch or an L a custom compound collider
//                    (physics.collider 'custom' + colliderVerts/colliderPieces — the Towers def's `compound`)
//   light            kind 'point' (default: color, intensity, distance, decay — no shadow)
//                    | 'spot' (angle π/6, penumbra 0.3, distance, decay, target) | 'directional'
//                    (target; its shadow frustum is FITTED to the built meshes — `fit: false` to
//                    keep three's) | 'hemisphere' (color = sky, groundColor, intensity).
//                    spot/directional: castShadow (true), shadowMapSize, `target` = a WORLD point
//                    aimed by rotation — place a directional OUTSIDE the scene on its sun side
//   camera           lookAt, fov, aspect — the app's own /create Camera marker
//   spline           points [{pos, radius}], closed, color
//   terrain          terrain {size, segments (<= 48), seed, amplitude, frequency, octaves, ridged, warp,
//                    falloff 'flat'|'island'|'bowl', offsetX, offsetZ} — the app's parametric Terrain (C1)
//   (any non-kit)    scale [x, y, z] | n · children [objects] on a mesh too (visual parts riding it)
//   group / empty    children [objects] (names resolve inside groups too)
//   (any primitive)  children [objects] too (36-fb-water) — built in the parent's LOCAL frame, so
//                    they ride its body: a floating boat = a dynamic hull (collider 'hull' = the
//                    hull mesh alone) carrying its stripe and mast
//   mirror           of (a named object/group), opacity (0.15), prefix — reflected across x = 0
//   kit              pack*, item* (a pack item NAME, e.g. 'architecture-kit' / 'WallStone'), scale?
//                    ([x,y,z] or a number) — a PACK PIECE as a reference (30c packRefs.js): written
//                    as a stub the app refills from PACKS_BASE, so a level of 100 pieces stays small.
//                    Kept TOP-LEVEL (physics only reads top-level objects); `physics` sets its
//                    collider (custom compound boxes/wedges for doorways, stairs, trees).
//                    33-scenes: an item whose pack row carries a `behavior` (a door, a chest, a
//                    lever — contract P2) is placed through importFile like an Explorer drop: an
//                    animated import with the row's behavior + LOD group, saved as an `animRef`
// MATERIAL (every mesh type): color, roughness (0.85), metalness (0), emissive +
//   emissiveIntensity (1), opacity (< 1 → transparent), flatShading, side ('double' | 'back'),
//   toon (MeshToonMaterial), physical (MeshPhysicalMaterial — also implied by any of:
//   clearcoat, clearcoatRoughness, transmission, thickness, ior, sheen, sheenColor,
//   sheenRoughness, iridescence, specularIntensity)
// LOD (any object): lod {fallback?, levels: [{source: 'self'|'pack'|…, ref?, screenSize?}, …]} — the
//   object's userData.lod (lodGroupCore). 40 F14: `fallback: true` = the object's own primitives are a
//   STAND-IN drawn only while its real model (the pack levels) is loading or unreachable; the card
//   draws the real model (every level is built before the thumbnail)
// FLAGS (any object): physics {mode, mass, restitution, friction, ...} (userData.physics) ·
//   shadow false (no cast/receive) · pick 'through' (select-through shells: walls, glass) ·
//   origin [x, y, z] (the local pivot a Door preset swings about) · anim '<preset>' | [..]
//   (door, drawer, elevator, turntable, pulse, fade — key or name; an AUTHORED clip, run it with
//   a Play Animation node) · fur {preset?, ...furCore fields} (groups too) · hair {preset?, style?, color?, ...hairCore fields} · particles '<preset>' | {preset, ...overrides} (sparkles, fire,
//   smoke, dust, confetti, sparks) · water '<preset>' | {preset, shape?, level?, look?, waves?, bubbles?,
//   flow?, density?} (36: a water volume, userData.water — pool aquarium ocean lake river lava swamp toxic
//   ice; a static sensor unless `physics` says otherwise) · bubbles {…} (a standalone bubble emitter) ·
//   scale [x,y,z] | n · fluid 'none'|'collide'|'float' (36-fb: how a Fluid emitter's water meets it)
//   93 types: portal (portal: {level | scene, spawn?, transition fade|iris|card|none, show}) · checkpoint
//   (checkpoint: {label, show}) — the app's own doorway / pad; its arrow points -Z (rot turns it). The
//   game's Levels table rides `physics: {levels: {list, keep, unlock, loading}}`
//   a directional light may say shadowRadius (metres around its target) instead of being fitted to everything
//   plain triangles: {type:'mesh', positions: [x, y, z, ...], index: [a, b, c, ...], flatShading?: false}
//   cloth and ropes: {type:'cloth', preset, cloth?: settings, on?: <object that carries it>, cut?: [<objects that cut it>]} ·
//   {type:'rope', preset, rope?: settings, a?, b?: {on?: <object>, at}} (softbody/softPresets.js names the presets)
//   any mesh or group at the top level may be breakable: {pattern, pieces, strength, hold, ...} (breaking/breakCore.js)
//   36-fb types: fluidemitter (fluidEmitter: settings over the defaults, area merged) · flowpath
//   (flowPath: {kind river|pipe, points (object-local), width, depth, speed, strength, recycle, show,
//   color, opacity}) — graphs may carry `rotor` (Rotate / Motor) and `flowfloat` nodes
// ENV — a custom sky: {preset: 'custom' | '<preset>', base?: '<preset>', exposure,
//   background: '#hex' | {top, bottom} (a gradient; `background` keeps the bottom colour),
//   fog: {color, near, far} | null, ground: {color, roughness?} (a solid ground disc that takes
//   the shadows), sun: {color, intensity, dir (FROM the scene TOWARD the sun) | position} | null,
//   hemi: {sky, ground, intensity} | null}. Any of those keys (or preset 'custom') builds a custom
//   payload from the base preset (default: the named preset, else studio); exposure is applied once.
// LOADER FLAGS: --out <dir> (scenes-repo tree + index.json) · --only <slug,..> (a subset, index
//   MERGED) · --def <file.json,..> (defs from JSON; a same-slug def REPLACES the built-in one) ·
//   env APP_URL, MODULES_REPO (the sibling modules checkout: zips + modules/<id>/<id>.def.json)
// THE CARD: rendered with the scene's own look (background, fog, environment rig, authored
//   lights, shadows), the post stack's tone curve else none, through thumb.camera, else view,
//   else a 3/4 fit of the content (floor slabs excluded); the private studio pair only lights a
//   scene with no light at all.
//
// 24-A A3 (the PR #192 follow-up): the node/edge helpers are ONE module-scope
// `graphBuilder()` and `remapData` walks every own string field. Both are meant to leave
// every earlier def byte-identical, and that is CHECKED, not believed — build the same def
// with the script before and after the change and compare the two trees:
//
//   APP_URL=https://theprototype.app:5177/ node scripts/author-templates.cjs --only towers --out /tmp/towers-before
//   (edit)  APP_URL=https://theprototype.app:5177/ node scripts/author-templates.cjs --only towers --out /tmp/towers-after
//   node scripts/compare-authored.cjs /tmp/towers-before /tmp/towers-after
//
// compare-authored.cjs unzips each .tpscene, strips what a build mints afresh every run
// (`changedAt`/`createdAt`/`at` stamps, the session uuid, and every object uuid — replaced
// by its order of first appearance, so the graph's remapped references still have to
// agree) and diffs the rest; the thumbnails are compared by size only (an offscreen render
// is not bit-stable across GPU drivers).
const { chromium } = require('playwright');
const {
	APP_URL,
	MODULES_REPO,
	sceneLint,
	NO_LINT,
	lintPacks,
	REPO_OUT,
	ONLY,
	FILE_DEFS,
	HUMAN_TEXT_KEYS,
	moduleDef
} = require('./author/config.cjs');
const { fetchMusic, runAgentSteps, installDefModules } = require('./author/steps.cjs');
const { pageBuildFn } = require('./author/page/index.cjs');
const { writeOutputs } = require('./author/write-out.cjs');

// ---- the template defs: scripts/templates/, ONE FILE PER TEMPLATE (34 R4 A3) ------------
// The defs, their shared builders (gray, graphBuilder) and the authoring-order table live in
// scripts/templates/ (index.cjs). This file is the RUNNER: the schema doc above and the browser
// drive below. The rest is split by job (TEMP-21): scripts/author/config.cjs (flags, paths),
// steps.cjs (music, agent steps, module installs), page/ (the build that runs INSIDE the app
// page, one file per stage) and write-out.cjs (the seed + scenes-repo files).
const DEFS = require('./templates/index.cjs').loadDefs(moduleDef);
let lintErrors = 0;

(async () => {
	// 30 author-kit: the REAL GPU. `--use-angle=gl` fell back to SwiftShader on Linux, so every
	// card was a software render. The ANGLE backend is per platform — tests/e2e/helpers.cjs
	// GPU_ARGS, which is where the measurements behind it live.
	const angle = process.platform === 'win32' ? 'd3d11' : process.platform === 'darwin' ? 'metal' : 'vulkan';
	const browser = await chromium.launch({
		headless: true,
		args: [
			'--disable-background-timer-throttling',
			'--disable-renderer-backgrounding',
			'--use-gl=angle',
			'--use-angle=' + angle,
			...(angle === 'vulkan' ? ['--enable-features=Vulkan'] : []),
			'--enable-gpu',
			'--ignore-gpu-blocklist'
		]
	});
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
	await ctx.addInitScript(() => {
		localStorage.setItem('debugStores', 'true');
		localStorage.setItem('hasSeenDisclaimer', 'true');
		localStorage.setItem('hasSeenWelcome', 'true');
	});
	const page = await ctx.newPage();
	page.on('pageerror', (e) => console.log('PAGEERROR: ' + e.message.split('\n')[0]));
	// 36 F11: the in-page graphTidy report
	page.on('console', (m) => /^\[(graphTidy|library)\]/.test(m.text()) && console.log(m.text())); // TEMP-01: and the library report
	await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
	await page.waitForFunction(() => window.__tp?.test.v1 && !!window.__tp.test.v1.sessions, null, { timeout: 180000 }); // options are the 3rd arg
	await page.waitForTimeout(2000);
	// 30 author-kit: say which GPU the thumbnails are rendered on — a SwiftShader card is
	// not the one a user's display would show, and nothing else in the run would tell
	const gpu = await page.evaluate(() => {
		const gl = document.createElement('canvas').getContext('webgl2');
		const info = gl?.getExtension('WEBGL_debug_renderer_info');
		return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown';
	});
	console.log('GPU: ' + gpu + (/swiftshader/i.test(gpu) ? '  (WARN software rendering)' : ''));

	/** @type {Record<string, {entry: any, bytes: Buffer, thumb: Buffer|null}>} */
	const built = {};
	// 30 author-kit: `--def` files replace a same-slug DEFS entry in place, or append
	const allDefs = DEFS.map((d) => FILE_DEFS.find((f) => f.slug === d.slug) ?? d).concat(
		FILE_DEFS.filter((f) => !DEFS.some((d) => d.slug === f.slug))
	);
	const defs = ONLY ? allDefs.filter((d) => ONLY.includes(d.slug)) : allDefs;
	if (ONLY && defs.length !== ONLY.length)
		console.log('  WARN --only names a slug DEFS does not have: ' + ONLY.join(','));
	// a module-owned def whose file is absent must not quietly drop its row from a full
	// --out rebuild (that rebuilds index.json from scratch) — refuse instead.
	// (Without --out only TEMPLATE kinds are written, so a missing game def is moot there.)
	const missing = defs.filter((d) => d.missingModuleDef).map((d) => d.slug);
	if (missing.length && REPO_OUT) {
		console.log(`  FATAL module def(s) not found under ${MODULES_REPO}/modules: ${missing.join(',')} — set MODULES_REPO to a modules checkout that has them`);
		await browser.close();
		process.exit(1);
	}
	for (const def of defs.filter((d) => !d.missingModuleDef)) {
		// C5.3: a game thumbnail wants the GAME, not a grey box — install its module and
		// run its generator first. Skipped (with a warning, never a failure) when the
		// sibling modules checkout has no zips, the helpers.cjs installModule contract.
		await installDefModules(page, def);
		// 28-G: a def's music is fetched HERE in node (the page has no business reaching a
		// CDN, and the file belongs to no repo); the page hands the bytes to the Explorer,
		// which is what makes them a scene asset the .tpscene bundles.
		const music = def.music ? { ...def.music, b64: (await fetchMusic(def.music)).toString('base64') } : null;
		// 24-A A4: one-shot SOUNDS a graph plays (a def-level list, ADDITIVE). Same fetch and
		// the same Explorer drop as the track, but NOT the music slot: a chime is a scene
		// asset a Sound node addresses through '$sound:<key>', never background music.
		const sounds = [];
		for (const snd of def.sounds ?? []) sounds.push({ ...snd, b64: (await fetchMusic(snd)).toString('base64') });
		if (def.agentSteps) await runAgentSteps(page, def);
		// functions do not cross into the page: it only needs to know not to clear what the steps built
		const plain = def.agentSteps ? { ...def, agentSteps: undefined, keepScene: true } : def;
		const out = await page.evaluate(pageBuildFn(), { d: plain, music, sounds, humanTextKeys: [...HUMAN_TEXT_KEYS] });
		const bytes = Buffer.from(out.bytes, 'base64');
		const thumb = out.thumb ? Buffer.from(out.thumb.split(',')[1], 'base64') : null;
		if (out.thumbError) console.log('  THUMB FAILED (' + def.slug + '): ' + out.thumbError);
		built[def.slug] = { entry: def, bytes, thumb };
		console.log(`${def.kind} ${def.slug}: scene ${bytes.length} B, thumb ${thumb ? thumb.length : 0} B`);
		// 34 B3: every scene this writes is linted first (scripts/scene-lint.cjs) — an unknown
		// node, env preset, helper/eye layer, spawn in a wall, a nondeterministic script... is an
		// ERROR and nothing is written; warnings print. `--no-lint` skips it (say why in the PR).
		if (!NO_LINT) {
			const findings = [...sceneLint.lintDef(def), ...sceneLint.lintBytes(bytes, { packs: lintPacks })];
			const n = sceneLint.print(`  scene-lint ${def.slug}`, findings, { quiet: true });
			lintErrors += n.error;
		}
	}
	await browser.close();
	if (lintErrors) {
		console.error(`\nscene-lint: ${lintErrors} error(s) — nothing written (fix the defs, or --no-lint to override)`);
		process.exit(1);
	}

	writeOutputs(defs, built);
})();
