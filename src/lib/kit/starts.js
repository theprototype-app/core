// roadmap 112 'Starts by rule' — kit.starts: the START RULE a game sets from code or nodes, a player's TEAM, a
// player's OWN start, and Respawn.
//
// WHAT IS SHARED AND WHAT IS LOCAL
//   rule / teams / team / start   kit DOCUMENT (authority-written): one answer for the whole session, so every
//                                 page agrees who is on which team and where each player starts. The app reads
//                                 the slice where it picks a start (spawnPick.mySpawn): a player's own start, else
//                                 the rule (the kit's, else the scene's `play.starts`).
//   respawn / `respawned`         LOCAL: a player is moved on their own page (the app's host seam; no host — the
//                                 sim, a module test — answers false).
//
// A start is a NAME or id of a scene object (resolved on each page: its feet and its arrow), or `{position, yaw}`
// from code. A pure piece: it imports only the settings leaf.

import { isStartRule, MAX_TEAMS } from '../startSettings.js';
import spec from './starts.spec.js';

/** the most players the slice keeps a team / start for */
export const MAX_START_ROWS = 64;

const initial = () => ({ rule: null, teams: null, team: {}, start: {} });

/** @param {any} v @returns {number} 1..MAX_TEAMS, or 0 */
const teamNo = (v) => {
	const n = Math.floor(Number(v));
	return n >= 1 && n <= MAX_TEAMS ? n : 0;
};
/** @param {any} v */
const peerKey = (v) => (typeof v === 'string' ? v.slice(0, 64) : '');

/** the farthest a `{position}` start may be from the origin on any axis, in metres */
export const MAX_START_COORD = 100000;

/** an angle in radians wrapped to -pi..pi @param {number} a */
const wrapYaw = (a) => {
	// remainder first: exact for any finite a, where a - 2pi * floor(...) loses every digit past ~1e15
	let w = a % (2 * Math.PI);
	if (w > Math.PI) w -= 2 * Math.PI;
	else if (w <= -Math.PI) w += 2 * Math.PI;
	return w;
};

/**
 * a start as the slice keeps it: a name / id, or `{position, yaw}` (every axis within MAX_START_COORD, yaw wrapped to
 * -pi..pi); null = none, and also what anything else answers (a position out of range is refused, never moved)
 * @param {any} v
 */
export function normalizeStartRef(v) {
	if (typeof v === 'string') return v.trim().slice(0, 120) || null;
	const p = v?.position;
	if (!Array.isArray(p) || p.length < 3) return null;
	const xyz = p.slice(0, 3).map(Number);
	if (!xyz.every((x) => Number.isFinite(x) && Math.abs(x) <= MAX_START_COORD)) return null;
	const yaw = Number(v.yaw);
	return { position: xyz, yaw: Number.isFinite(yaw) ? wrapYaw(yaw) : 0 };
}

/** @param {any} raw @param {(v: any) => any} each */
function rows(raw, each) {
	/** @type {Record<string, any>} */
	const out = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [k, v] of Object.entries(raw).slice(0, MAX_START_ROWS)) {
		const value = each(v);
		if (peerKey(k) && value) out[peerKey(k)] = value;
	}
	return out;
}

/** one row set or cleared; a new row past the cap is refused @param {Record<string, any>} map @param {string} key @param {any} value */
function withRow(map, key, value) {
	const next = { ...map };
	if (!value) delete next[key];
	else if (!(key in next) && Object.keys(next).length >= MAX_START_ROWS) return null;
	else next[key] = value;
	return next;
}

export default {
	spec,
	initial,
	/** @param {any} raw */
	normalize(raw) {
		const teams = Math.floor(Number(raw?.teams));
		return {
			rule: isStartRule(raw?.rule) ? raw.rule : null,
			teams: teams >= 2 && teams <= MAX_TEAMS ? teams : null,
			team: rows(raw?.team, teamNo),
			start: rows(raw?.start, normalizeStartRef)
		};
	},
	ops: {
		/** @param {any} s @param {any[]} args */
		setRule(s, [rule, teams]) {
			if (rule != null && rule !== '' && rule !== 'scene' && !isStartRule(rule)) return { result: { ok: false, reason: 'the start rule is ring, slots, random, team or scene' } };
			const next = isStartRule(rule) ? rule : null;
			const n = Math.floor(Number(teams));
			let count = s.teams;
			if (Number.isFinite(n) && n !== 0) {
				if (n < 2 || n > MAX_TEAMS) return { result: { ok: false, reason: 'teams are 2 to ' + MAX_TEAMS + ' (0 leaves them)' } };
				count = n;
			}
			return next === s.rule && count === s.teams ? { result: { ok: true } } : { slice: { ...s, rule: next, teams: count } };
		},
		/** @param {any} s @param {any[]} args @param {any} ctx */
		setTeam(s, [team, player], ctx) {
			const who = peerKey(player) || peerKey(ctx.from);
			if (!who) return { result: { ok: false, reason: 'no player' } };
			const t = teamNo(team);
			if (!t && Number(team) !== 0) return { result: { ok: false, reason: 'a team is 1 to ' + MAX_TEAMS + ' (0 = automatic)' } };
			if ((s.team[who] ?? 0) === t) return { result: { ok: true } };
			const map = withRow(s.team, who, t);
			return map ? { slice: { ...s, team: map } } : { result: { ok: false, reason: 'too many players' } };
		},
		/** @param {any} s @param {any[]} args @param {any} ctx */
		setStart(s, [point, player], ctx) {
			const who = peerKey(player) || peerKey(ctx.from);
			if (!who) return { result: { ok: false, reason: 'no player' } };
			const ref = normalizeStartRef(point);
			// a start that does not read (a position past MAX_START_COORD, not a number) is refused, never a clear
			if (!ref && point != null && point !== '') return { result: { ok: false, reason: 'a start is an object name or {position: [x, y, z] within ' + MAX_START_COORD + ' m, yaw}' } };
			if (JSON.stringify(s.start[who] ?? null) === JSON.stringify(ref)) return { result: { ok: true } };
			const map = withRow(s.start, who, ref);
			return map ? { slice: { ...s, start: map } } : { result: { ok: false, reason: 'too many players' } };
		}
	},
	/** @param {any} ctx */
	make(ctx) {
		const s = () => ctx.slice() ?? initial();
		return {
			/** @param {string} rule @param {number} [teams] */
			setRule: (rule, teams = 0) => ctx.request('setRule', [rule, teams]),
			/** @param {number} team @param {string} [player] */
			setTeam: (team, player = '') => ctx.request('setTeam', [team, player]),
			/** @param {string | {position: number[], yaw?: number}} point @param {string} [player] */
			setStart: (point, player = '') => ctx.request('setStart', [point, player]),
			respawn: () => !!ctx.local.host?.respawn?.(),
			team: () => Number(ctx.local.host?.team?.() ?? s().team[ctx.me() ?? ''] ?? 0) || 0,
			rule: () => s().rule ?? '',
			on: ctx.on,
			extra: {
				/** the slice as the app reads it: `{rule, teams, team: {peer: n}, start: {peer: ref}}` */
				current: () => s(),
				/** the app's host `{respawn() -> moved, team() -> my team}` (null detaches) @param {any} host */
				attach(host) {
					ctx.local.host = host ?? null;
				},
				/** the app put this player back on their start (a fall, a Respawn, a restart) @param {any} [why] */
				noteRespawned(why) {
					ctx.emitLocal('respawned', { why: why ?? 'respawn' });
				}
			}
		};
	}
};
