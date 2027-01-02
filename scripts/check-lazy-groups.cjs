#!/usr/bin/env node
// @ts-nocheck -- a node CLI over JSON the build writes; svelte-check has no node types here
// lazy-group-guard — A LAZY manualChunks GROUP LOADS EARLY WHEN ANY ONE OF ITS MODULES IS IMPORTED
// STATICALLY FROM ANOTHER FILE (first-use-chunk, #946: #924's 'first-use' group held two cores the
// recording / bake files import statically, so those files fetched the whole group with them).
// Nothing failed; the file just loaded at the wrong moment. This reads the build's chunk graph
// (.svelte-kit/output/client/.vite/manifest.json, the same file boot-size.cjs walks) and fails when
//   1. a lazy group's chunk is in the STATIC boot set of the play or the editor page, or
//   2. a chunk OUTSIDE the group imports a group chunk statically and that (group, importer) pair is
//      not in ALLOWED below. The message names the importing file.
// Lazy groups are read from vite.config.ts: every codeSplitting group written `{ name: 'x', priority: 50, ...`
// (priority 50 = below every boot group = the lazy convention there), so a new lazy group is guarded
// without touching this file.
//
//   node scripts/check-lazy-groups.cjs [--root <tree>] [--json]
//
// Needs a finished `npm run build`. Exit 0 green, 1 a group loads early, 2 could not read the build.
const fs = require('node:fs');
const path = require('node:path');
const { pageRoots, closure } = require('./boot-size.cjs');

/**
 * Intended static doors: a lazy group the named file imports statically ON PURPOSE (the group is that
 * file's own lazy half and loads with it). Key = group name, value = { importer stable name: reason }.
 * The importer name is the manifest name of a shared chunk or the source path of an entry, so it survives
 * a rebuild. A NEW importer is a red until it is read and listed here WITH a reason. Keep it small:
 * the first choice is a group nothing imports statically (see CLAUDE.md, boot-diet notes).
 */
const ALLOWED = {
	'soft-run': {
		tools: 'the AI tools read the cloth and rope presets (editor only, lazy)',
		'src/lib/ai/propPaths/index.js': 'the AI reads and writes cloth.*, rope.* and breakable.* (editor only, lazy)',
		'src/components/menu/inspector/shapeSections.js': 'the Inspector, Cloth, Rope and Breakable: they draw, pick and check through the runtime (lazy)'
	},
	// tiny modules that only declare and import only boot code: loading one early changes nothing (scripts/editor-bits.cjs)
	'editor-bits': '*',
	// build-files-room: one feature's small modules (scripts/lazy-bits.cjs). Like editor-bits they only declare and import only
	// boot code, so arriving with any importer runs nothing extra: the cost is a few KB (2 to 9 KB gzip a file, measured)
	'export-run': '*',
	'game-shell-bits': '*',
	'game-level-bits': '*',
	'ai-bits': '*',
	'model-edit-bits': '*',
	'rig-bits': '*',
	'shadow-bits': '*',
	'vector-in-bits': '*',
	'gizmo-bits': '*',
	'npc-bits': '*',
	'hair-map-bits': '*',
	'vr-panel-bits': '*',
	'vr-game-input': {
		vrControls: 'the VR controls: Scene starts VR game input when they load (one fetch)',
		pointer: 'the VR pointer reads the game surface rows',
		vrPanel: 'the VR tour panel draws on the game surface',
		'src/lib/gameKit.js': 'the game kit re-exports VR game input',
		'src/lib/hoverInput.js': 'hover input reads the controller ray',
		'src/lib/agentPanels.js': 'agent panels draw on the VR game surface',
		'src/lib/agent/screenshotHud.js': 'a HUD screenshot draws through the HUD canvas painter'
	},
	'sequence-run': {
		'video-desk': 'the cut runtime reads the Timeline\'s evaluation (sequenceEval). Never the other way round: every page fetches the player as it starts',
		cameraMoves: 'the key tools read sequenceEval (lazy)',
		'src/lib/cameraMoveLibrary.js': 'saved camera moves read sequenceEval (lazy)',
		'src/components/editors/TimelineEditor.svelte': 'the Timeline editor is the player\'s door',
		'src/components/film/FilmMode.svelte': 'film mode plays the sequence',
		'src/lib/connector/throughCamera.js': 'a camera cut reads the player',
		'src/lib/recording/offlineRender.js': 'an offline render steps the player'
	},
	'node-editor-tools': {
		'src/components/editors/FlowCanvas.svelte': 'the Node editor itself (Nodes.svelte tidies and lints the drawn cards); a lazy window since 2.0 EDIT-06',
		'src/lib/nodes/flowCodeView.js': 'Convert to code',
		'src/lib/vr/logicPanel.js': 'Tidy layout'
	},
	'record-bake': {
		momentCore: 'recording / moment export sizes and paths',
		recorder: 'the recorder',
		'src/components/menu/dialogs/RecordingDialog.svelte': 'the recording dialog',
		'src/components/moment/MomentDialog.svelte': 'the moment dialog',
		'src/lib/bake/bakeApply.js': 'a baked scene applied',
		'src/lib/bake/probeApply.js': 'baked light probes applied (itself loaded lazily by bakeApply, with the baked scene)',
		'src/lib/bake/bakeRunner.js': 'a bake run',
		'src/lib/moment/momentExport.js': 'a moment export',
		'src/lib/recording/offlineRender.js': 'an offline render'
	},
	// the panels and the AI tools read coat-record; one of them in this list would download the drawing with it
	'scene-effects': {
		'src/lib/cinematic/cinematicView.js': 'the Cinematic view, which draws the same wet surfaces'
	},
	'underlay-edit': {
		tools: 'the Reference images window\'s tool chunk',
		'src/components/menu/UnderlayWindow.svelte': 'the Reference images window'
	},
	'video-desk': {
		'opentype.js/dist/opentype.module.js': 'caption burn-in text outlines',
		'src/components/editors/CutInspector.svelte': 'the cut inspector',
		'src/components/editors/TimelineEditor.svelte': 'the Timeline editor',
		'src/lib/ai/assistant.js': 'caption jobs from the assistant',
		'src/lib/ai/timelineRun.js': 'a timeline run',
		cameraMoves: 'the key tools a timeline run shares with the Timeline\'s Camera move dialog (both lazy)',
		'src/lib/cameraMoveLibrary.js': 'saved camera moves, with the same key tools (the two camera move dialogs and a shot list load it)',
		'src/lib/recording/exportAudio.js': 'audio export mixes cuts',
		'src/lib/vendor/vhacd/vhacd.js': 'shared worker glue, lazy',
		'src/lib/vendor/wawoff2/decompress.js': 'shared decoder glue, lazy'
	}
};

function arg(name) {
	const i = process.argv.indexOf(name);
	return i < 0 ? null : process.argv[i + 1] ?? '';
}

const ROOT = path.resolve(arg('--root') ?? path.join(__dirname, '..'));
const PAGES = { play: 'play.html', editor: 'index.html' };

function fail2(msg) {
	console.error(`check-lazy-groups: ${msg}`);
	process.exit(2);
}

function lazyGroups() {
	const src = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
	const written = [...src.matchAll(/\{\s*name:\s*'([^']+)',\s*priority:\s*50\b/g)].map((m) => m[1]);
	// build-files-room: the groups spread in from scripts/lazy-bits.cjs are not written out in vite.config.ts
	const listed = src.includes('lazy-bits.cjs') ? Object.keys(require('./lazy-bits.cjs').LAZY_BITS) : [];
	return [...written, ...listed];
}

function run() {
	const manifestPath = path.join(ROOT, '.svelte-kit/output/client/.vite/manifest.json');
	if (!fs.existsSync(manifestPath)) fail2(`no manifest at ${manifestPath}: run npm run build first`);
	const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
	const byFile = new Map();
	for (const [key, rec] of Object.entries(m)) byFile.set(rec.file, { key, ...rec });
	const man = { m, byFile };
	const name = (key) => {
		const rec = m[key];
		const k = key;
		if (rec?.name && k.startsWith('_')) return rec.name;
		return k.startsWith('_') ? rec?.file ?? k : k.replace(/^.*node_modules\//, '');
	};

	const groups = lazyGroups();
	if (!groups.length) fail2('no lazy group (priority 50) found in vite.config.ts');
	const keysOf = new Map(groups.map((g) => [g, Object.keys(m).filter((k) => k.startsWith('_') && m[k].name === g)]));
	const problems = [];
	const seen = [];

	// 1. a group in a boot set
	for (const [page, html] of Object.entries(PAGES)) {
		const p = path.join(ROOT, 'build', html);
		if (!fs.existsSync(p)) fail2(`no ${p}: run npm run build first`);
		const { js } = closure(pageRoots(fs.readFileSync(p, 'utf8')), man);
		for (const g of groups)
			for (const k of keysOf.get(g)) if (js.has(m[k].file)) problems.push(`${g}: in the boot set of ${page} (${m[k].file})`);
	}
	// 2. a static importer outside the group
	for (const g of groups) {
		const ks = keysOf.get(g);
		if (!ks.length) continue; // folded into another chunk or empty: nothing to guard
		seen.push(g);
		if (ALLOWED[g] === '*') continue; // any file may import it; the boot half above still holds
		for (const [k2, r2] of Object.entries(m)) {
			if (ks.includes(k2) || r2.name === g) continue;
			const hit = (r2.imports ?? []).filter((x) => ks.includes(x));
			if (!hit.length) continue;
			// a lazy leaf file's name ends in a hash of its members: any new Inspector section changes it
			const who = name(k2).replace(/^(lazy-\w+)-[a-z0-9]+$/, '$1');
			if (!Object.prototype.hasOwnProperty.call(ALLOWED[g] ?? {}, who))
				problems.push(`${g}: imported statically by ${who} (${r2.file}); a lazy group must hold only modules nothing imports statically, move the shared module out of the group or list this door in ALLOWED with a reason`);
		}
	}
	if (process.argv.includes('--json')) console.log(JSON.stringify({ groups: seen, problems }, null, 1));
	else {
		console.log(`lazy groups checked: ${seen.join(', ')}`);
		for (const p of problems) console.log(`FAIL ${p}`);
		if (!problems.length) console.log(`PASS ${seen.length} lazy groups: none in a boot set, every static importer is a listed door`);
	}
	process.exit(problems.length ? 1 : 0);
}

run();
