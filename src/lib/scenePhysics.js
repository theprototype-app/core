import { writable, derived, get } from 'svelte/store';
import { normalizeLayers } from './layersCore.js';
import { sessionNow } from './sessionClock'; // 25-E: stamps another peer compares
import { createSingletonSync, nextStamp } from './singletonSync.js'; // NET-08
import { peers } from '../stores/appStore';
import { normalizeLocomotion, normalizeSpawn } from './locomotionPolicy'; // 30b P3/P4
import { normalizeBounds } from './teleportRules'; // 31 K1
import { normalizeReach } from './playReach'; // 31-towers P1
import { startsValue } from './startSettings'; // roadmap 112 (a leaf)
import { normalizePassThrough, PASS_DEFAULTS } from './selectThrough'; // 36 F22 (a leaf)
import { normalizeLevelsTable } from './gameLevels/table.js'; // 93 LP0 (a leaf)
import { coerceTouchLayout } from './touchActions'; // 102b-play: the author's touch layout (a leaf)
import { storedVisitors } from './playVisitors.js'; // what visitors may click (a leaf)
import { cleanSoundSet } from './worldSound/surfaces.js'; // world sounds (a leaf)
import { normalizeGameMenus } from './gameMenusCore.js'; // 92: title / pause / saves / auto-admit (pure)

// CL-A A6 / 21-B B1: scene-wide physics settings. ONE shared object for the
// whole session, replicated as its OWN latest-wins singleton message (the
// sceneMusic pattern: a changedAt stamp resolves races; deliberately NOT
// piggybacked on environment, which round-trips through preset export/import).
//
// B1 widened the payload from "just gravity" to ground / bounds / material /
// damping / ccd / timeScale / play. That adds ZERO wire surface: the message
// `type` is unchanged, so there is no new conn.on('data') case, no canApply
// entry, no handshake work (peerHandler already pushes scenePhysicsState()) and
// no handleDisconnected cleanup. That is the whole argument for housing the
// play-mode block here rather than minting a `sceneplay` singleton.
//
// physics.js reads these at world creation AND subscribes during a run, so a
// mid-sim change applies live on the stepping peer.

export const DEFAULT_GRAVITY = -9.81;

/** The shipped default state — anything equal to this writes NO `physics` key
 * into a save, so an older build sees exactly the file it wrote before. */
/** 197-int: where a walker's shown feet (and so its eye) stand: see `play.feet` in normalizeScenePhysics */
export const PLAY_FEET = ['capsule', 'ground'];
export const DEFAULT_SCENE_PHYSICS = Object.freeze({
	gravity: DEFAULT_GRAVITY,
	ground: { enabled: true, height: 0, friction: 0.6, restitution: 0 },
	bounds: { limit: -100, action: 'respawn' },
	material: { friction: null, restitution: null },
	damping: { linear: 0, angular: 0.05 },
	ccd: false,
	timeScale: 1,
	play: { interaction: 'grab', grounded: false, simOnPlay: false },
	// 24-A A1: THE KNOCK — a hand or a walking player hitting a dynamic body. An
	// ADDITIVE nested block rather than a fourth `play.interaction`, because grab and
	// knock coexist (grip grabs, an open controller knocks). `enabled: false` by default
	// is the whole compatibility story: Towers and every saved scene behave
	// byte-identically, which knock-physics asserts as its counterfactual. `maxSpeed`
	// clamps BELOW throwVelocity's MAX_LINVEL (20) so a game can keep a ball hittable;
	// `predict` is the non-initiator's local prediction (riskiest part of A1, so it is
	// one switch away from off).
	knock: { enabled: false, gain: 1, maxSpeed: 12, minSpeed: 0.3, radius: 0.12, spin: 0.5, predict: true },
	changedAt: 0
});

const BOUNDS_ACTIONS = ['freeze', 'respawn', 'delete'];
// 30 P3: the play cursor. 'locked' (the crosshair under pointer lock) is the default and
// is NEVER written — a normalized play block carries `cursor` only when it is 'free' — so
// every scene saved before this, and every scene that does not use it, stays byte-identical.
const PLAY_CURSORS = ['free', 'locked'];
const INTERACTIONS = ['grab', 'click', 'off'];

/** @param {any} v @param {number} lo @param {number} hi @param {number} fallback */
function num(v, lo, hi, fallback) {
	const n = typeof v === 'number' ? v : Number(v);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(lo, Math.min(hi, n));
}

/** null stays null ("use rapier's own"), anything else clamps.
 * @param {any} v @param {number} lo @param {number} hi */
function nullableNum(v, lo, hi) {
	if (v == null) return null;
	const n = Number(v);
	if (!Number.isFinite(n)) return null;
	return Math.max(lo, Math.min(hi, n));
}

/** 36 F22: the editor's "Selection passes through" — null at the defaults (omitted).
 * @param {any} raw */
function normalizePick(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const pass = normalizePassThrough(raw);
	const same = pass.water === PASS_DEFAULTS.water && pass.transparent === PASS_DEFAULTS.transparent && pass.triggers === PASS_DEFAULTS.triggers;
	return same ? null : pass;
}

/** 36 F22: what a GAME's rays opt back in to hitting ({water?: true, triggers?: true});
 * null when nothing is (omitted). @param {any} raw */
function normalizeRayHits(raw) {
	if (!raw || typeof raw !== 'object') return null;
	/** @type {any} */
	const out = {};
	if (raw.water === true) out.water = true;
	if (raw.triggers === true) out.triggers = true;
	return Object.keys(out).length ? out : null;
}

/** `{[key]: value}` when there is a value, `{}` when not — for fields that are ABSENT at
 * their default. @param {string} key @param {any} value */
function optional(key, value) {
	return value == null ? {} : { [key]: value };
}

/** 38 R8 (NOTES-38 #4): the top "Playing · Press Esc to stop" banner in play mode. The DEFAULT
 *  (show the hint) is never written; a scene may hide it or put its own words there.
 *  @param {any} v @returns {{mode: 'hide'} | {mode: 'custom', text: string} | null} */
export function normalizePlayBanner(v) {
	if (!v || typeof v !== 'object') return null;
	if (v.mode === 'hide') return { mode: 'hide' };
	if (v.mode === 'custom') return { mode: 'custom', text: typeof v.text === 'string' ? v.text.slice(0, 80) : '' };
	return null;
}

/** 102b-play: a scene's touch layout = the device layout's own coercion; an empty one is no layout.
 *  @param {any} v @returns {import('./touchActions').TouchLayout | null} */
export function normalizeSceneTouch(v) {
	const layout = coerceTouchLayout(v);
	return layout && Object.keys(layout.items).length ? layout : null;
}

/** @param {any} v @param {boolean} fallback */
function bool(v, fallback) {
	return typeof v === 'boolean' ? v : fallback;
}

/** @param {any} v @param {string[]} options @param {string} fallback */
function pick(v, options, fallback) {
	return typeof v === 'string' && options.includes(v) ? v : fallback;
}

/** Copy every key of `raw` that `known` did not claim — a newer peer's field
 * survives a round trip through OUR editor instead of being silently deleted.
 * @param {any} raw @param {any} known @param {string[]} claimed */
function withUnknown(raw, known, claimed) {
	if (!raw || typeof raw !== 'object') return known;
	/** @type {any} */
	const out = { ...known };
	for (const key of Object.keys(raw)) if (!claimed.includes(key)) out[key] = raw[key];
	return out;
}

/** 85 H6: `{position, target}` of finite triples, else null @param {any} raw @returns {{position: number[], target: number[]} | null} */
export function normalizeStartViewField(raw) {
	const ok = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e6);
	if (!raw || typeof raw !== 'object' || !ok(raw.position)) return null;
	const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
	return { position: raw.position.map(r), target: ok(raw.target) ? raw.target.map(r) : [0, 0, 0] };
}

/**
 * The ONE boundary normalizer — every store write (local edit, remote apply,
 * handshake, restore) goes through it. Clamps live HERE, not in the setters, so
 * a hostile or stale payload cannot install a value the UI could never produce.
 * Unknown keys are preserved verbatim, at the top level and inside each block.
 * @param {any} raw
 */
export function normalizeScenePhysics(raw) {
	const source = raw && typeof raw === 'object' ? raw : {};
	const d = DEFAULT_SCENE_PHYSICS;
	const groundRaw = source.ground && typeof source.ground === 'object' ? source.ground : {};
	const boundsRaw = source.bounds && typeof source.bounds === 'object' ? source.bounds : {};
	const materialRaw = source.material && typeof source.material === 'object' ? source.material : {};
	const dampingRaw = source.damping && typeof source.damping === 'object' ? source.damping : {};
	const playRaw = source.play && typeof source.play === 'object' ? source.play : {};
	const knockRaw = source.knock && typeof source.knock === 'object' ? source.knock : {};
	/** @type {any} */
	const state = {
		gravity: num(source.gravity, -20, 5, d.gravity),
		ground: withUnknown(
			groundRaw,
			{
				enabled: bool(groundRaw.enabled, d.ground.enabled),
				height: num(groundRaw.height, -500, 500, d.ground.height),
				friction: num(groundRaw.friction, 0, 2, d.ground.friction),
				restitution: num(groundRaw.restitution, 0, 1, d.ground.restitution)
			},
			['enabled', 'height', 'friction', 'restitution']
		),
		bounds: withUnknown(
			boundsRaw,
			{
				limit: num(boundsRaw.limit, -10000, 0, d.bounds.limit),
				action: pick(boundsRaw.action, BOUNDS_ACTIONS, d.bounds.action)
			},
			['limit', 'action']
		),
		material: withUnknown(
			materialRaw,
			{
				friction: nullableNum(materialRaw.friction, 0, 2),
				restitution: nullableNum(materialRaw.restitution, 0, 1)
			},
			['friction', 'restitution']
		),
		damping: withUnknown(
			dampingRaw,
			{
				linear: num(dampingRaw.linear, 0, 5, d.damping.linear),
				angular: num(dampingRaw.angular, 0, 5, d.damping.angular)
			},
			['linear', 'angular']
		),
		ccd: bool(source.ccd, d.ccd),
		timeScale: num(source.timeScale, 0.1, 2, d.timeScale),
		play: withUnknown(
			playRaw,
			{
				interaction: pick(playRaw.interaction, INTERACTIONS, d.play.interaction),
				grounded: bool(playRaw.grounded, d.play.grounded),
				simOnPlay: bool(playRaw.simOnPlay, d.play.simOnPlay),
				// 30 P3: present only when free (see PLAY_CURSORS)
				...(pick(playRaw.cursor, PLAY_CURSORS, 'locked') === 'free' ? { cursor: 'free' } : {}),
				// 30b P3/P4: present only when authored (locomotionPolicy's normalizers), so a
				// scene that never used them stays byte-identical
				...optional('locomotion', normalizeLocomotion(playRaw.locomotion)),
				...optional('spawn', normalizeSpawn(playRaw.spawn)),
				// roadmap 112: the start rule {rule, teams, fall} — present only when the scene set one (absent = ring)
				...optional('starts', startsValue(playRaw.starts)), // the default and any extra key (a seed) leave no block
				// 31 K1: the bounded teleport's area, present only when authored
				...optional('bounds', normalizeBounds(playRaw.bounds)),
				// 31-towers P1: grab REACH in metres from the player's body — present only when
				// authored (absent = no limit, every scene before it)
				...optional('reach', normalizeReach(playRaw.reach)),
				// 36 F22: a game's rays skip water + triggers unless it opts back in here
				...optional('rayHits', normalizeRayHits(playRaw.rayHits)),
				// 38 R8: the play banner, present only when not the default hint
				...optional('banner', normalizePlayBanner(playRaw.banner)),
				// 95 SM3: a published game's players may share moments (the last 10 s) — present only
				// when the author allowed it (absent = off, every scene before it)
				...(playRaw.moments === true ? { moments: true } : {}),
				// world sounds: steps and hits are heard (worldSound/door.js). Present only when on: a new scene has it
				// (NEW_SCENE_PHYSICS), a scene saved before 2.10 does not say and stays silent
				...(playRaw.worldSounds === true ? { worldSounds: true } : {}),
				// which version each surface plays and who is not heard walking (worldSound/surfaces.js); kept when the switch is off
				...optional('soundSet', cleanSoundSet(playRaw.soundSet)),
				// walker-feet-above-ground: walking with no Character Controller node is the DEFAULT WALKER (gravity, a
				// jump, standing on boxes, climbing steps). ALWAYS a boolean (2.0): a block that does not say is ON, the one
				// default; false = the eye-height pin. A file from before formatMinor 6 that did not say meant the pin, and
				// is opened with `walker: false` written out (format/sceneSteps.js, step U05); nothing here reads a missing
				// key as "an old scene". Anything else that is not `true` (a `null` from an older writer) is off.
				walker: playRaw.walker === undefined ? true : playRaw.walker === true,
				// 197-int (owner ruling, 8 Dec): READ OLD, WRITE NEW. Where the eye and the feet a walker shows stand:
				// 'capsule' = on the capsule's bottom, a skin over the ground (every release to 1.96: a file that does not
				// say keeps its eye height), 'ground' = on the ground under it (charController's rest gap; a new scene,
				// NEW_SCENE_PHYSICS). ALWAYS present, so a file that did not say is saved with its old height written out.
				feet: pick(playRaw.feet, PLAY_FEET, 'capsule'),
				// 102b-play: the AUTHOR's touch-button layout, shipped with the scene — present only
				// when one was saved (a player's own layout on their device still wins, item by item)
				...optional('touch', normalizeSceneTouch(playRaw.touch)),
				// no walk stick on a touch screen (a scene to look at and tap): present only when switched off
				...(playRaw.walkStick === false ? { walkStick: false } : {}),
				// 92 (GC1/GC2/GC5/GC8): the game's title screen, pause rule, save slots and auto-admit —
				// present only when authored (gameMenusCore.js; a newer app's config is kept verbatim)
				...optional('menus', normalizeGameMenus(playRaw.menus)),
				// what visitors may do besides touching things: present only when set (absent = touch only; a rule this version cannot read is kept, and is touch only)
				...optional('visitors', storedVisitors(playRaw.visitors))
			},
			['interaction', 'grounded', 'simOnPlay', 'cursor', 'locomotion', 'spawn', 'bounds', 'reach', 'rayHits', 'banner', 'moments', 'worldSounds', 'soundSet', 'walker', 'feet', 'touch', 'walkStick', 'menus', 'starts', 'visitors']
		),
		// A1: the 20 ceiling is throwVelocity's MAX_LINVEL, restated rather than imported —
		// this module is store-only and the response clamps through clampThrow anyway
		knock: withUnknown(
			knockRaw,
			{
				enabled: bool(knockRaw.enabled, d.knock.enabled),
				gain: num(knockRaw.gain, 0, 5, d.knock.gain),
				maxSpeed: num(knockRaw.maxSpeed, 0.5, 20, d.knock.maxSpeed),
				minSpeed: num(knockRaw.minSpeed, 0, 5, d.knock.minSpeed),
				radius: num(knockRaw.radius, 0.02, 1, d.knock.radius),
				spin: num(knockRaw.spin, 0, 2, d.knock.spin),
				predict: bool(knockRaw.predict, d.knock.predict)
			},
			['enabled', 'gain', 'maxSpeed', 'minSpeed', 'radius', 'spin', 'predict']
		),
		// 36 L2: "Hold camera until loaded" (startView.js) — present only when on, so a scene
		// that never used it stays byte-identical. Scene-wide like the rest of this block, and
		// housed here for the same reason the play block is: zero new wire surface.
		...(source.holdCamera === true ? { holdCamera: true } : {}),
		// 85 H6: the editor OPENING VIEW an author (or an agent) chose — where the editor camera starts
		// when the scene opens. Present only when authored; a save writes it as the payload's `camera`
		// instead of the saver's live view (sessions.buildSessionPayload). Nobody's camera moves on set.
		...optional('startView', normalizeStartViewField(source.startView)),
		// 36 F22: Configure Scene ▸ Advanced ▸ "Selection passes through" — present only when it
		// differs from the defaults (water on, transparent + triggers off)
		...optional('pick', normalizePick(source.pick)),
		// 36-fb-water F14: "Start simulation on load" (sim/simOnLoad.js) — same rule: present only when on
		...(source.simOnLoad === true ? { simOnLoad: true } : {}),
		// 36-fb S3: ONE particle budget across every Fluid emitter — present only when set
		// (a scene that never touched it stays byte-identical); 200..20000
		...(typeof source.fluidBudget === 'number' && Number.isFinite(source.fluidBudget)
			? { fluidBudget: Math.round(Math.max(200, Math.min(20000, source.fluidBudget))) }
			: {}),
		// 93 LP0: the game's ONE Levels table (+ its keep list and loading screen) — present only when
		// authored, so a scene that never used it stays byte-identical (gameLevels/table.js)
		...optional('levels', normalizeLevelsTable(source.levels)),
		// 102b-arrange: the scene's LAYERS (name, colour, lock) — present only when authored (layersCore.js)
		...optional('layers', normalizeLayers(source.layers)),
		changedAt: typeof source.changedAt === 'number' ? source.changedAt : 0
	};
	return withUnknown(source, state, [
		'gravity',
		'ground',
		'bounds',
		'material',
		'damping',
		'ccd',
		'timeScale',
		'play',
		'knock',
		'holdCamera',
		'startView',
		'pick',
		'simOnLoad',
		'fluidBudget',
		'levels',
		'layers',
		'changedAt',
		'type' // the wire envelope's own field, never state
	]);
}

/** the shared scene state (B1: the whole object, not just gravity) */
/** walker-feet-above-ground: what a NEW scene starts with (the app's first scene, New scene, Clear everything): the
 * default walker on, its feet on the ground. */
export const NEW_SCENE_PHYSICS = Object.freeze({ play: Object.freeze({ walker: true, feet: 'ground', worldSounds: true }) });
export const scenePhysicsState_ = writable(normalizeScenePhysics(NEW_SCENE_PHYSICS));

/** convenience view: just the gravity number (physics + UI read this) */
export const sceneGravity = writable(DEFAULT_GRAVITY);
scenePhysicsState_.subscribe((s) => sceneGravity.set(s.gravity));

/** ground config (physics.js subscribes to this for the live rebuild) */
export const scenePhysicsGround = derived(scenePhysicsState_, (s) => s.ground);
/** out-of-bounds config. NOT named `sceneBounds` — that is sceneBounds.js */
export const scenePhysicsBounds = derived(scenePhysicsState_, (s) => s.bounds);
/** play-mode block ({interaction, grounded, simOnPlay, cursor?: 'free', spawn?: {position, yaw}, banner?, moments?: true, walker?: true}) */
export const scenePlay = derived(scenePhysicsState_, (s) => s.play);
/** A1: the knock block ({enabled, gain, maxSpeed, minSpeed, radius, spin, predict}) */
export const sceneKnock = derived(scenePhysicsState_, (s) => s.knock);
/** solver defaults ({material, damping, ccd, timeScale}) */
export const scenePhysicsDefaults = derived(scenePhysicsState_, (s) => ({
	material: s.material,
	damping: s.damping,
	ccd: s.ccd,
	timeScale: s.timeScale
}));

const NESTED = ['ground', 'bounds', 'material', 'damping', 'play', 'knock'];

/**
 * Apply a change locally + replicate (latest-wins). Nested blocks MERGE, so a
 * caller may pass `{ground: {height: 2}}` without restating the friction.
 * @param {any} partial
 */
export function setScenePhysics(partial) {
	localWrite?.();
	const current = get(scenePhysicsState_);
	/** @type {any} */
	const merged = { ...current, ...(partial ?? {}) };
	for (const key of NESTED) {
		if (partial && partial[key] && typeof partial[key] === 'object')
			merged[key] = { ...current[key], ...partial[key] };
	}
	// a gesture can write several times inside one millisecond, and a >= guard on
	// the receiving side would drop every write after the first — bump past the
	// previous stamp so the sequence stays strictly increasing
	const state = normalizeScenePhysics({
		...merged,
		changedAt: nextStamp(current.changedAt ?? 0)
	});
	scenePhysicsState_.set(state);
	scenePhysicsSync.broadcast({ type: 'scenephysics', ...state });
	return state;
}

/** 107b H1: told BEFORE every local write (hand edits get an undo step: ai/sceneSetupHistory.js registers it, so nothing
 * here reaches history) @type {(() => void) | null} */
let localWrite = null;
/** @param {(() => void) | null} fn */
export function watchScenePhysicsWrites(fn) {
	localWrite = fn;
}


/** Scene gravity (Inspector scene ▸ Physics slider). @param {number} g */
export function setSceneGravity(g) {
	setScenePhysics({ gravity: +g || 0 });
}

/** Back to earth. */
export function resetSceneGravity() {
	setScenePhysics({ gravity: DEFAULT_GRAVITY });
}

/** Remote/handshake apply: newest change wins (env pattern). A STRICTLY older
 * document is refused — an ordered DataConnection means an equal stamp arrived
 * later, so it is the newer intent. @param {any} data */
export function applyRemoteScenePhysics(data) {
	if (!scenePhysicsSync.newer(data?.changedAt ?? 0, get(scenePhysicsState_).changedAt ?? 0)) return;
	// THE WIRE, until protocol 2: a build before 2.0 sends `play.walker` only when on, so a message whose play block
	// does not say comes from one and means off (every 2.0 build sends the boolean). The file half is step U05.
	const play = data?.play && typeof data.play === 'object' ? data.play : {};
	if (typeof play.walker !== 'boolean') data = { ...data, play: { ...play, walker: false } };
	scenePhysicsState_.set(normalizeScenePhysics(data));
}

/** Handshake payload (singleton push, like environmentState/musicState). */
const scenePhysicsSync = createSingletonSync({ type: 'scenephysics', state: () => get(scenePhysicsState_), equalWins: true });

export function scenePhysicsState() {
	return scenePhysicsSync.message();
}

/** Save payload — null when the scene is at defaults, so a default scene writes
 * no `physics` key at all and an older build sees the file it always saw.
 * (The scenePostSnapshot precedent; sessions.js wires the call site.) */
export function scenePhysicsSnapshot() {
	const state = get(scenePhysicsState_);
	const { changedAt: _stamp, ...rest } = state;
	const { changedAt: _default, ...defaults } = DEFAULT_SCENE_PHYSICS;
	if (JSON.stringify(rest) === JSON.stringify(defaults)) return null;
	return { ...rest, changedAt: state.changedAt };
}

/**
 * 197-int (read old, write new): the physics block as a scene SIGNATURE reads it. A scene that never said where its
 * walker's feet stand is saved with `play.feet: 'capsule'` written out; that is the file saying what it always meant,
 * not a change, so the signature leaves the key out (and a block that is the defaults but for it is no block): an
 * old scene opened and left alone is not "changed", and every signature taken before 1.97 stays what it was.
 * @param {any} p @returns {any}
 */
export function physicsForSignature(p) {
	if (!p || typeof p !== 'object') return null;
	// 2.0 (step U05): the same for a walker that is off. A scene from before formatMinor 6 is opened with `play.walker:
	// false` written out, which is what its missing key always meant, so the signature leaves that out too.
	if (!p.play || (p.play.feet !== 'capsule' && p.play.walker !== false)) return p;
	const play = { ...p.play };
	if (play.feet === 'capsule') delete play.feet;
	if (play.walker === false) delete play.walker;
	const out = { ...p, play };
	const { changedAt: _stamp, ...rest } = out;
	const { changedAt: _default, ...defaults } = DEFAULT_SCENE_PHYSICS;
	return JSON.stringify(rest) === JSON.stringify(defaults) ? null : out;
}

/** walker-feet-above-ground: has the author set anything up here — not at the defaults, and not just a new scene's
 * start either (Clear's "is there a setup" question; a save still writes the new scene's `play.walker`) */
export function scenePhysicsSetUp(snap = scenePhysicsSnapshot()) {
	if (!snap) return false;
	const { changedAt: _s, ...rest } = snap;
	const { changedAt: _d, ...fresh } = normalizeScenePhysics(NEW_SCENE_PHYSICS);
	// 197-int: a scene saved before `play.feet` existed loads with its old feet written out: that is not a setup either
	// 2.0: ...and with its walker off written out (step U05), or with no block at all
	const { changedAt: _o, ...older } = normalizeScenePhysics({ play: { walker: false } });
	const { changedAt: _n, ...none } = normalizeScenePhysics(null);
	const now = JSON.stringify(rest);
	return now !== JSON.stringify(fresh) && now !== JSON.stringify(older) && now !== JSON.stringify(none);
}

/** Restore from a save. `replicate` re-broadcasts, so loading a scene into a
 * live room brings its physics config along (the jointsRestore precedent).
 *
 * A6: an ABSENT field RESETS to its default rather than leaving the room's value
 * alone, and that is the point — a scene load is a whole-world replace, so a
 * template must play identically in a room somebody had set to -2 gravity. "The
 * file says nothing" means "the author was at the default", not "keep yours".
 * normalizeScenePhysics gives every field that behaviour, not just gravity.
 * @param {any} payload @param {boolean} [replicate] */
export function scenePhysicsRestore(payload, replicate = false) {
	// NO early return on an absent payload: normalizeScenePhysics turns null into a
	// full DEFAULT state, which is exactly what A6 asks for — a file that says
	// nothing means "the author was at the defaults", so the room resets to them.
	const next = normalizeScenePhysics(payload);
	// a restore is an authoritative local write, so it must WIN over whatever
	// changedAt the save happens to carry (an old file's stamp is in the past).
	// Monotonic for the same reason setScenePhysics is: a restore can land in the
	// same millisecond as the write before it, and an equal stamp is a coin toss.
	next.changedAt = Math.max(sessionNow(), (get(scenePhysicsState_).changedAt ?? 0) + 1);
	scenePhysicsState_.set(next);
	if (replicate) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'scenephysics', ...next });
	}
}

/** test/debug view */
export function scenePhysicsDebug() {
	return JSON.parse(JSON.stringify(get(scenePhysicsState_)));
}
