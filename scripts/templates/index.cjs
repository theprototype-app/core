// scripts/templates — ONE FILE PER TEMPLATE (34 R4 A3).
//
// author-templates.cjs used to hold every def in one 3,100-line file that seven lanes edited at
// once (55 edits in one round, four fix chains). Each template def is its own file here now —
// `<slug>.cjs` exports the def — with the shared builders beside them (`_builders.cjs`: gray +
// graphBuilder; `_contest.cjs`: the contest text; `_level-kit.cjs`: the kit levels' colliders,
// pieces and play blocks). A NEW template is a new file plus ONE row below. Row order is the
// order the cards are authored and indexed (the bundled seed and the scenes repo index.json).
//
// The def SCHEMA is the comment block at the top of author-templates.cjs, which is still what
// authors them (the runner); the General-tab kit levels are listed by level-templates.cjs.

/** the template files, in authoring order (each exports ONE def) */
const TEMPLATE_FILES = [
	'level-blockout',
	// 33-integrate: the ONLINE 'Architecture shell' is the kit room (architecture-shell.cjs); this
	// greybox stays the OFFLINE seed's copy (remote: false — never written to --out)
	'architecture-shell-greybox',
	// 93: the starter for levels and progress (two levels, a portal, a checkpoint, a kept score)
	'two-levels',
	// 78 F27: the starter recipes at work (door, walk-up door, bell, guard)
	'starter-recipes',
	// 61-int G9: the starter for enemies (a guard on a Path that spots and chases; needs the navigation module)
	'guard-patrol',
	// 92 GC7: the starter that feels like a finished game (title, pause, third person, two save slots, a talking NPC)
	'starter-game',
	// 23-D3's Jam Room, a game since 30 visuals-core
	'jam-room',
	'towers',
	'stars-room',
	'make-a-mirror',
	'follow-the-beat',
	// 35-escape-room: The Alchemist's Escape (rules in the core `escape` module)
	'escape-room',
	// 35: tilt the board, roll the marble (rules: the core `marble` module)
	'marble-maze',
	// 35: Mini Golf (the core `minigolf` module holds the rules)
	'mini-golf',
	// 35-sky-obby: Sky Run, the floating obstacle course (the core `skyrun` module plays it)
	'sky-run',
	// 35: Target Toss (the core `targettoss` module judges it)
	'target-toss',
	// 36-water: the three water examples
	'aquarium',
	'pool-party',
	'island-ocean',
	// scene wind: grass, flags, smoke and washing in one wind
	'windy-hill',
	// cloth and ropes: a sail, mooring ropes, a crane chain, an awning, a flag and bunting
	'harbour',
	// cloth that tears: a gale, a swinging blade, a veil that parts
	'torn-banners',
	'castle-siege',
	// wind zones: a stage fan and an air grate, no weather
	'fan-stage',
	// long hair in the wind and under the shower
	'hair-salon',
	// fur on animals made of parts, tall grass on a whole hill, one wind and one rain for all of it
	'highland-meadow',
	// rain and wet surfaces: neon in the puddles, dry under the awning and by the fire
	'night-street',
	// 36-sim: Jiggle + Fluid tank examples
	'jelly-room',
	'fluid-tank-toy',
	// 36-backlog-21c (21-C8): Race (the core `race` module drives it)
	'race',
	// 36-fb F26: the Water works diorama (Fluid emitter, flow paths, Rotate / Motor, Float Along Flow)
	'water-works',
	// 73 AI6: the 1.55 starter — three objects in your own GLSL
	'shader-garden',
	// 2.0 (TEMP-12): the one place to start with the AI (took over from agent-workshop and game-plot)
	'ai-starter',
	// 94-int: the 1.57 starter — a tiny game set up for sharing (no module, no pack: its play link starts fast)
	'topple-tower',
	// 68-int: the 1.58 starter — a stage that keeps moving and a camera to film it with
	'film-set',
	// deep relief: stone, cobbles and a carving that rises out of a door, on flat boxes
	'old-courtyard',
	// 1.61: 3D text
	'text-sign',
	// 1.63: the pro look
	'product-shot',
	// AA5: the animation starter (keys, eases, a clicked clip), built with the AI's own tools
	'motion-starter',
	'storm-at-sea',
	// 63 PG4: the smallest complete game (the export suites' starter)
	'starter-dash'
];

/** games whose def is OWNED BY ITS MODULE (modules/<id>/<id>.def.json, read by moduleDef) */
const MODULE_DEFS = ['football', 'dungeon-realms', 'untangle', 'waves'];

/**
 * Every def, in authoring order.
 * @param {(id: string) => any} moduleDef reads a module-owned def from the sibling modules checkout
 */
function loadDefs(moduleDef) {
	return [
		...TEMPLATE_FILES.map((file) => require('./' + file + '.cjs')),
		// the def is the module's (see moduleDef); a checkout without it cannot author it
		...MODULE_DEFS.map((id) => moduleDef(id) ?? { slug: id, missingModuleDef: true }),
		// 30c level design: walkable GENERAL templates built from the kits (seed: false — kit
		// references need the pack CDN); the list lives in level-templates.cjs
		...require('../level-templates.cjs').LEVEL_DEFS
	];
}

module.exports = { TEMPLATE_FILES, MODULE_DEFS, loadDefs };
