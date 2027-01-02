// gaps-race-kart (G2) — kit.race: ORDERED GATES, LAPS, A COUNT-UP CLOCK, A BEST TIME — what a race
// scene used to build from checkpoint pads, an On Enter per gate, Once nodes and a count-down HUD
// timer (and could not time).
//
//   gates          LOCAL, the same on every peer: `register({id, order, radius?})` (a Race gate
//                  node registers its own object, flowRuntime). Sorted by order; the LAST one is
//                  the finish line. The rules (`configure({laps, win})`) are local the same way:
//                  a Start race node in the scene sets them on every peer.
//   progress       the kit DOCUMENT, one row per racer: `{at, gate, lap, lapAt, laps[], end, place}`.
//                  The authority accepts a gate only when it is that racer's NEXT one, so a gate
//                  out of order counts nothing and two peers seeing one pass change it once.
//   the clock      DERIVED from the row's stamps on the session clock (`at` .. `end` or now):
//                  nothing streams, a late joiner reads the same number. It starts at Start race
//                  (shared), else at the racer's own Play press (`enter`, asked by their peer).
//   best           per DEVICE (storage `race:<game>:<gates>x<laps>`), written by the racer's own
//                  device when it hears its own `finish`: that device alone hears `newBest`.
//   touch          `touchCheck(eye, positionOf, feetY, path)`: this player near their NEXT gate
//                  asks for it (pickups' recipe; every peer asks only for itself).
//   respawn        a passed gate with `respawn` on becomes the racer's own start (kit.starts), so
//                  a fall or a Respawn node puts them back at their last gate.

import { bodyDistance } from '../playReach.js';
import { pathBodyDistance } from '../walkPath.js';
import spec from './race.spec.js';

const initial = () => ({ started: 0, racers: {} });

/** @param {any} v @param {number} d */
const num = (v, d) => {
	const n = Number(v);
	return Number.isFinite(n) ? n : d;
};
const MAX_LAPS = 99;
/** @param {any} v */
const lapsOf = (v) => Math.min(MAX_LAPS, Math.max(1, Math.round(num(v, 1))));

/** the gates in race order: by order number, then id (two gates with one number keep a fixed order)
 * @param {Map<string, {order: number, radius: number}>} registry @returns {{id: string, order: number, radius: number}[]} */
export function orderedGates(registry) {
	return [...registry].map(([id, g]) => ({ id, order: g.order, radius: g.radius })).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** a racer's row at the start @param {number} at */
const freshRow = (at) => ({ at, gate: 0, lap: 0, lapAt: at, laps: /** @type {number[]} */ ([]), end: 0, place: 0 });

/** seconds between two stamps, to the millisecond @param {number} from @param {number} to */
const secs = (from, to) => Math.max(0, Math.round(to - from)) / 1000;

/**
 * A racer reaches gate `index` of `count` at `now`: the next row and what happened, or null when it is
 * not their next gate (or they have finished). Pure.
 * @param {any} row @param {number} index @param {number} count @param {number} laps @param {number} now
 * @returns {{row: any, lap: {n: number, time: number} | null, finished: {time: number} | null} | null}
 */
export function passGate(row, index, count, laps, now) {
	if (!row || row.end || count < 1 || index !== row.gate) return null;
	if (index + 1 < count) return { row: { ...row, gate: index + 1 }, lap: null, finished: null };
	const time = secs(row.lapAt, now);
	const next = { ...row, gate: 0, lap: row.lap + 1, lapAt: now, laps: [...row.laps, time].slice(-MAX_LAPS) };
	if (next.lap < laps) return { row: next, lap: { n: next.lap, time }, finished: null };
	next.end = now;
	return { row: next, lap: { n: next.lap, time }, finished: { time: secs(row.at, now) } };
}

export default {
	spec,
	initial,
	/** @param {any} raw */
	normalize(raw) {
		/** @type {Record<string, any>} */
		const racers = {};
		for (const [id, r] of Object.entries(raw?.racers && typeof raw.racers === 'object' ? raw.racers : {}).slice(0, 64)) {
			const row = /** @type {any} */ (r);
			racers[String(id).slice(0, 64)] = {
				at: num(row?.at, 0),
				gate: Math.max(0, Math.round(num(row?.gate, 0))),
				lap: Math.max(0, Math.round(num(row?.lap, 0))),
				lapAt: num(row?.lapAt, 0),
				laps: (Array.isArray(row?.laps) ? row.laps : []).slice(-MAX_LAPS).map((/** @type {any} */ t) => Math.max(0, num(t, 0))),
				end: Math.max(0, num(row?.end, 0)),
				place: Math.max(0, Math.round(num(row?.place, 0)))
			};
		}
		return { started: Math.max(0, num(raw?.started, 0)), racers };
	},
	ops: {
		/** the shared start: everyone back to gate 1, one clock @param {any} s @param {any[]} _a @param {any} ctx */
		start(s, _a, ctx) {
			return { slice: { started: ctx.now(), racers: {} }, events: [['started', {}]] };
		},
		/** a racer's own Play press: a fresh row, unless a shared start is running
		 * @param {any} s @param {any[]} args @param {any} ctx */
		enter(s, [player], ctx) {
			const by = String(player || ctx.from || '').slice(0, 64);
			if (!by) return { result: { ok: false, reason: 'no player' } };
			if (s.started) return s.racers[by] ? { result: { ok: true } } : { slice: { ...s, racers: { ...s.racers, [by]: freshRow(s.started) } } };
			return { slice: { ...s, racers: { ...s.racers, [by]: freshRow(ctx.now()) } } };
		},
		/** @param {any} s @param {any[]} args @param {any} ctx */
		gate(s, [gate, _order, respawn, player], ctx) {
			const id = String(gate ?? '').slice(0, 64);
			const by = String(player || ctx.from || '').slice(0, 64);
			if (!id || !by) return { result: { ok: false, reason: 'no gate named' } };
			const list = orderedGates(ctx.local.registry ?? new Map());
			const index = list.findIndex((g) => g.id === id);
			if (index < 0) return { result: { ok: false, reason: 'not a race gate' } };
			const now = ctx.now();
			const row = s.racers[by] ?? freshRow(s.started || now);
			const laps = lapsOf(ctx.local.rules?.laps);
			const hit = passGate(row, index, list.length, laps, now);
			if (!hit) return { result: { ok: false, reason: row.end ? 'finished' : 'wrong gate', next: row.end ? 0 : list[row.gate]?.order ?? 0 } };
			/** @type {[string, any][]} */
			const events = [['gatePassed', { id, by, order: list[index].order, lap: row.lap + 1 }]];
			/** @type {[string, string, any[]][]} */
			const also = [];
			if (respawn !== false && respawn !== 0 && respawn !== 'false') also.push(['starts', 'setStart', [id, by]]);
			if (hit.lap) events.push(['lapDone', { by, lap: hit.lap.n, time: hit.lap.time }]);
			if (hit.finished) {
				hit.row.place = Object.values(s.racers).filter((/** @type {any} */ r) => r.end).length + 1;
				events.push(['finish', { by, time: hit.finished.time, place: hit.row.place, laps, gates: list.length }]);
				if (ctx.local.rules?.win && hit.row.place === 1) also.push(['round', 'win', ['race']]);
			}
			return { slice: { ...s, racers: { ...s.racers, [by]: hit.row } }, events, also, result: { ok: true, lap: hit.row.lap, finished: !!hit.finished } };
		}
	},
	/** @param {any} ctx */
	make(ctx) {
		/** gate id -> {order, radius} (LOCAL: the same on every peer) @type {Map<string, {order: number, radius: number}>} */
		const registry = (ctx.local.registry ??= new Map());
		/** @type {{laps: number, win: boolean}} */
		const rules = (ctx.local.rules ??= { laps: 1, win: false });
		/** @type {Map<string, number>} gate id -> when this peer last asked for it */
		const asked = (ctx.local.asked ??= new Map());
		const s = () => ctx.slice() ?? initial();
		const mine = () => s().racers[ctx.me() ?? ''] ?? null;
		const bestKey = () => 'race:' + (ctx.local.game || ctx.read('levels')?.game || ctx.gameKey()) + ':' + registry.size + 'x' + lapsOf(rules.laps);
		const best = () => Math.max(0, Number(ctx.storage?.get?.(bestKey(), 0)) || 0);
		if (!ctx.local.wired) {
			ctx.local.wired = true;
			// this device's own finish: keep its best (and say so, here only)
			ctx.kit?.()?.on?.('race.finish', (/** @type {any} */ e) => {
				if (!ctx.storage || !e || e.by !== ctx.me() || !(e.time > 0)) return;
				const was = best();
				if (was && was <= e.time) return;
				ctx.storage.set(bestKey(), e.time);
				ctx.emitLocal('newBest', { best: e.time, was });
			});
		}
		const gate = (/** @type {any} */ id, order = 1, respawn = true, player = '') => ctx.request('gate', [id, order, respawn, player]);
		return {
			gate,
			/** @param {number} [laps] @param {boolean} [win] */
			start: (laps, win) => {
				if (laps !== undefined) rules.laps = lapsOf(laps);
				if (win !== undefined) rules.win = win === true;
				return ctx.request('start', []);
			},
			time: () => {
				const r = mine();
				return r ? secs(r.at, r.end || ctx.now()) : 0;
			},
			lap: () => {
				const r = mine();
				return r ? Math.min(lapsOf(rules.laps), r.lap + 1) : 1;
			},
			laps: () => lapsOf(rules.laps),
			lapTime: () => mine()?.laps.at(-1) ?? 0,
			bestLap: () => {
				const laps = mine()?.laps ?? [];
				return laps.length ? Math.min(...laps) : 0;
			},
			best,
			nextGate: () => {
				const r = mine();
				if (r?.end) return 0;
				return orderedGates(registry)[r?.gate ?? 0]?.order ?? 0;
			},
			finished: () => !!mine()?.end,
			place: () => mine()?.place ?? 0,
			on: ctx.on,
			/** app only (not on `api.kit`): a registered gate's touch radius, or null @param {string} id */
			touchFacts: (id) => {
				const g = registry.get(String(id ?? ''));
				return g ? { radius: g.radius } : null;
			},
			tracked: { register: 1 },
			extra: {
				/** A gate (the same on every peer): `{id, order?: 1, radius?: 3 (m, for touch), touch?: true}`. Returns off. @param {any} def */
				register(def) {
					const id = String(def?.id ?? '').slice(0, 64);
					if (!id) return () => {};
					const entry = { order: Math.min(99, Math.max(1, num(def.order, 1))), radius: Math.min(30, Math.max(0.5, num(def.radius, 3))), touch: def.touch !== false, respawn: def.respawn !== false };
					registry.set(id, entry);
					return () => {
						if (registry.get(id) === entry) registry.delete(id);
					};
				},
				/** the rules (the same on every peer): `{laps?: 1, win?: false}` @param {any} opts */
				configure(opts) {
					if (opts?.laps !== undefined) rules.laps = lapsOf(opts.laps);
					if (opts?.win !== undefined) rules.win = opts.win === true;
				},
				/** registered gate ids, in race order */
				ids: () => orderedGates(registry).map((g) => g.id),
				/** THIS player pressed Play: their clock starts (unless a shared start is running) */
				enter: () => ctx.request('enter', []),
				/** every racer: `[{id, lap, gate, time, finished, place, laps[]}]`, leader first */
				standings: () => {
					const now = ctx.now();
					return Object.entries(s().racers)
						.map(([id, r]) => ({ id, lap: /** @type {any} */ (r).lap, gate: r.gate, time: secs(r.at, r.end || now), finished: !!r.end, place: r.place, laps: [...r.laps] }))
						.sort((a, b) => (a.place || 1e9) - (b.place || 1e9) || b.lap - a.lap || b.gate - a.gate || a.time - b.time);
				},
				/** name the game the device best is filed under (default: the kit levels' game) @param {string} id */
				useGame: (id) => {
					ctx.local.game = String(id ?? '');
				},
				/**
				 * THIS player touches: only their NEXT gate is looked at (a gate out of order counts
				 * nothing), within its radius of the player's body or of the walk moves since the last
				 * check (a fast kart steps over a gate otherwise). Returns the id asked, or ''.
				 * @param {number[]} eye @param {(id: string) => number[] | null} positionOf
				 * @param {number} [feetY] @param {[number, number, number][][]} [path]
				 */
				touchCheck(eye, positionOf, feetY, path) {
					const r = mine();
					if (r?.end) return '';
					const next = orderedGates(registry)[r?.gate ?? 0];
					const reg = next && /** @type {any} */ (registry.get(next.id));
					if (!next || !reg?.touch) return '';
					const now = ctx.now();
					if ((asked.get(next.id) ?? 0) > now - 1000) return '';
					const p = positionOf(next.id);
					if (!p) return '';
					const at = { x: p[0], y: p[1], z: p[2] };
					const feet = feetY ?? eye[1] - 1.6;
					let d = bodyDistance(at, { x: eye[0], y: eye[1], z: eye[2] }, feet);
					if (d > next.radius && path) for (const [from, to] of path) d = Math.min(d, pathBodyDistance(at, from, to, eye[1] - feet));
					if (d > next.radius) return '';
					asked.set(next.id, now);
					gate(next.id, next.order, reg.respawn);
					return next.id;
				}
			}
		};
	}
};
