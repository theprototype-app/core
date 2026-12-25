// 34 R2 (T3) — THE KIT, piece by piece: ONE table, one row per piece.
//
// A row is `{name, piece}` where `piece` = `{spec, initial, normalize?, ops, tick?, make}` (see
// core.js). The row ORDER is the order of `api.kit`'s keys and of the palette groups. A new piece
// is a new pair of files (`<piece>.js` + `<piece>.spec.js`) plus ONE row here — the sdk/index.js
// rule. 34-kit-core owns this file and kit-core's rows; 34-kit-entities ADDS rows (spawner,
// health, mover) and owns those files.

import rules from './rules.js';
import round from './round.js';
import levels from './levels.js';
import score from './score.js';
import pickups from './pickups.js';
import starts from './starts.js';
import race from './race.js';
import chase from './chase.js';
import { spawnerPiece } from './spawner.js';
import { healthPiece } from './health.js';
import { moverPiece } from './mover.js';

/** @type {{name: string, piece: any}[]} */
export const KIT_PIECES = [
	{ name: 'rules', piece: rules }, // reach, jump, bounds, the grab veto
	{ name: 'round', piece: round }, // the phase machine menu -> intro -> playing <-> paused -> won/lost -> results
	{ name: 'levels', piece: levels }, // the level table, unlocks, stars, per-device progress, modes
	{ name: 'score', piece: score }, // the shared score, per-player rows, device best, leaderboard
	{ name: 'pickups', piece: pickups }, // collect once, respawn, grants (score, time, …), touch
	{ name: 'starts', piece: starts }, // roadmap 112: the start rule, teams, a player's own start, respawn
	{ name: 'race', piece: race }, // gaps G2: ordered gates, laps, a count-up clock, the device best time
	{ name: 'chase', piece: chase }, // a wall that hunts the players along a path (rules lazy: chase/)
	// 34-kit-entities (one runtime shared through kit/entityHub.js; spawner is the primary row)
	{ name: 'spawner', piece: spawnerPiece }, // entities with per-copy state, the kitentity wire
	{ name: 'health', piece: healthPiece }, // hit points on entities, death as an event
	{ name: 'mover', piece: moverPiece } // steering, separation, stuck recovery, knock-back
];
