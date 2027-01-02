// kit.chase: A WALL THAT HUNTS THE PLAYERS along a path (a storm, smoke, an avalanche).
//
//   the run     the kit DOCUMENT: `{off, run: {at, s, v}}` = where the front was, when, how fast. Every device works out
//               the same place from the session clock. Written about once a second at most, by the authority.
//   settings    LOCAL, the same on every peer: the Chase wall node (flowRuntime `configure`).
//   the rules   chase/chaseWallCore.js, stepped by chase/chaseHost.js: LAZY (kit/runtime loads it when a scene has a wall),
//               so this file stays small. The host writes `local.feel`, which the values read.
//   caught      seen by the caught player's OWN device; it asks for `back` (the front goes back, never forward).

import spec from './chase.spec.js';

const initial = () => ({ off: false, run: null });
const fin = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/** @param {any} r @returns {{at: number, s: number, v: number} | null} */
const runOf = (r) => (fin(r?.at) && fin(r?.s) && fin(r?.v) && Math.abs(r.s) <= 1e6 ? { at: r.at, s: r.s, v: Math.min(240, Math.max(0, r.v)) } : null);

/** the front stays a place: no further than this along the path (m), and a player before the start counts this far at most (m) */
const MAX_S = 1e6;
const SLACK = 500;

const NONE = Object.freeze({ gap: 0, on: false, dark: 0, sound: 0, wind: 0, bits: 0, shake: 0, front: Object.freeze([0, 0, 0]), heading: 0 });

export default {
	spec,
	initial,
	/** @param {any} raw */
	normalize: (raw) => ({ off: raw?.off === true, run: runOf(raw?.run) }),
	ops: {
		/** again from behind the players: the host sets the new run @param {any} _s */
		start: (_s) => ({ slice: initial() }),
		/** @param {any} _s */
		stop: (_s) => ({ slice: { off: true, run: null } }),
		/** the authority's own step (null = nobody plays: the next Play starts fresh) @param {any} s @param {any[]} args @param {any} ctx */
		run(s, [raw], ctx) {
			// never asked over the wire: `from` is the asker's own word, `sender` is the connection (kit/core.js)
			if (ctx.sender || (ctx.from && ctx.from !== ctx.me())) return { result: { ok: false, reason: 'the authority moves the wall' } };
			if (s.off) return { result: { ok: false, reason: 'stopped' } };
			const next = runOf(raw);
			return { slice: { ...s, run: next && { ...next, at: Math.min(next.at, ctx.now()) } } };
		},
		/** a player starts again behind the front: it gives room @param {any} s @param {any[]} args @param {any} ctx */
		back(s, [player, raw, caught], ctx) {
			const next = runOf(raw);
			// over the wire a player speaks for themselves only; the authority's own step names whom it caught
			const by = String(ctx.sender || (ctx.from === ctx.me() && player) || ctx.from || '').slice(0, 64);
			if (!next || !s.run || s.off) return { result: { ok: false, reason: 'no wall' } };
			const at = ctx.now();
			const here = Math.min(MAX_S, s.run.s + (s.run.v * Math.max(0, at - s.run.at)) / 1000);
			// a player asks for room where a player can be: never further back than the start and the largest room there is
			const back = ctx.local.config?.back;
			const floor = -(SLACK + 4 * (fin(back) ? Math.min(5000, Math.max(1, back)) : 190));
			// the pace after it stays the wall's own: at most the fastest an honest request can ask (see setBack), clamped as wallConfig does
			const pace = ctx.local.config?.speed;
			const v = ctx.sender ? Math.min(next.v, 1.3 * (fin(pace) ? Math.min(120, Math.max(0.5, pace)) : 30)) : next.v;
			/** @type {[string, any][]} */
			const events = caught ? [['caught', { by }]] : [];
			return { slice: { ...s, run: { at, s: Math.min(here, Math.max(floor, next.s)), v } }, events };
		}
	},
	/** @param {any} ctx */
	make(ctx) {
		const feel = () => ctx.local.feel ?? NONE;
		return {
			start: () => ctx.request('start', []),
			stop: () => ctx.request('stop', []),
			gap: () => feel().gap,
			chasing: () => feel().on,
			dark: () => feel().dark,
			sound: () => feel().sound,
			gust: () => feel().wind,
			bits: () => feel().bits,
			shake: () => feel().shake,
			front: () => feel().front,
			heading: () => feel().heading,
			on: ctx.on,
			/** app only (not on `api.kit`): the host's side */
			host: {
				/** @returns {{off: boolean, run: {at: number, s: number, v: number} | null}} */
				state: () => ctx.slice() ?? initial(),
				config: () => ctx.local.config ?? null,
				run: (/** @type {any} */ run) => ctx.request('run', [run]),
				/** @param {any} run @param {boolean} caught @param {string} [who] default: this player */
				back: (run, caught, who = '') => ctx.request('back', [who, run, caught]),
				/** @param {any} f null = no wall for this player */
				feel: (f) => void (ctx.local.feel = f)
			},
			extra: {
				/** the wall's settings, the same on every peer; null = the scene has none
				 * @param {Record<string, any> | null} config `path` = a Path object's uuid, or `points: [[x, y, z], ...]` */
				configure(config) {
					ctx.local.config = config ?? null;
					if (!config) ctx.local.feel = null;
				}
			}
		};
	}
};
