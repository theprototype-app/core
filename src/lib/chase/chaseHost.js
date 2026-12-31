// The wall behind you, stepped: LAZY (kit/runtime.js loads it when a scene has a Chase wall). The rules are
// chaseWallCore.js, the shared state is kit.chase. Two jobs a frame: this player's own distance (what they feel, and
// whether it took them), and, on the authority only, how fast the front goes.
import { TRACK_SLACK, asRun, hunted, makeTrack, nextRun, progressOn, setBack, startRun, trackPoint, wallAt, wallConfig, wallFeel } from './chaseWallCore.js';

/** a player counts this long after they press Play: the first frames still stand at the editor's camera (ms) */
const SETTLE_MS = 500;
/** after a catch nothing is asked again until the answer had time to arrive (ms) */
const DEAF_MS = 1500;
/** another player under the front this long has no way to ask (a play guest): the authority gives them room (ms) */
const STUCK_MS = 2500;
/** farther than this in one frame = somebody was put there, not flown (m) */
const PUT = 25;
/** starting again within this of the last time is the same gate (m) */
const SAME = 20;

/**
 * @typedef {{
 *   now: () => number, isAuthority: () => boolean,
 *   me: () => number[] | null, others: () => {id: string, at: number[]}[], held: () => boolean,
 *   points: (config: any) => number[][] | null, restart: () => boolean, calm: () => boolean
 * }} ChaseDeps
 * `me` = where this player is, null = not playing or already home; `others` = the other players still in the game;
 * `held` = the game is paused or over: the front waits; `restart` = back to the start or the last gate, false = there is none
 */

/** @param {any} wall kit.impls.chase.host @param {ChaseDeps} deps */
export function createChaseHost(wall, deps) {
	/** @type {any} */ let seenConfig = null;
	let cfg = wallConfig({});
	/** @type {import('./chaseWallCore.js').Track | null} */ let track = null;
	/** @type {number[][]} */ let points = [];
	let builtAt = -Infinity;
	/** each player's last place and progress @type {Map<string, {at: number[], s: number, since: number, seen: number}>} */
	const players = new Map();
	/** who has been under the front since when, the authority's own list @type {Map<string, number>} */
	const under = new Map();
	let deafUntil = 0;
	let again = 0;
	/** @type {number | null} */ let lastStart = null;
	/** a player who was put back sees the front where they asked for it until the keeper's answer is here: it never stands
	 * between them and the way for that moment @type {{run: any, until: number} | null} */
	let asked = null;

	/** @param {string} id @param {number[]} at @param {number} now @returns {{s: number, ready: boolean, put: boolean}} */
	function progress(id, at, now) {
		const t = /** @type {import('./chaseWallCore.js').Track} */ (track);
		const last = players.get(id);
		const put = !!last && Math.hypot(at[0] - last.at[0], at[1] - last.at[1], at[2] - last.at[2]) > PUT;
		// a place comes from a peer's camera message: it counts on the path and a little before and after it, no further
		const s = Math.min(t.total + TRACK_SLACK, Math.max(-TRACK_SLACK, progressOn(t, at[0], at[2], last && !put ? last.s : null)));
		const since = last?.since ?? now;
		players.set(id, { at: [...at], s, since, seen: now });
		return { s, ready: now - since >= SETTLE_MS, put: put && now - since >= SETTLE_MS };
	}

	function rebuild(/** @type {any} */ config, /** @type {number} */ now) {
		if (config === seenConfig && now - builtAt < 1000) return;
		if (config !== seenConfig) cfg = wallConfig(config);
		seenConfig = config;
		builtAt = now;
		points = deps.points(config) ?? [];
		track = makeTrack(points);
	}

	/** give this player room where they start again @param {number} s @param {boolean} caught @param {any} run @param {number} now */
	function giveRoom(s, caught, run, now) {
		again = lastStart !== null && Math.abs(s - lastStart) < SAME ? again + 1 : 0;
		lastStart = s;
		const back = setBack(run, now, s, cfg, again);
		asked = { run: back, until: now + DEAF_MS };
		wall.back(back, caught);
	}

	/** the height of the path where the front stands @param {number} x @param {number} z */
	function heightAt(x, z) {
		let best = Infinity;
		let y = 0;
		for (let i = 0; i < points.length - 1; i++) {
			const [a, b] = [points[i], points[i + 1]];
			const dx = b[0] - a[0];
			const dz = b[2] - a[2];
			const k = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / Math.max(1e-6, dx * dx + dz * dz)));
			const off = Math.hypot(a[0] + dx * k - x, a[2] + dz * k - z);
			if (off < best) {
				best = off;
				y = a[1] + (b[1] - a[1]) * k;
			}
		}
		return y;
	}

	/** the front as this player sees it @param {any} run the shared one @param {number} now */
	function seen(run, now) {
		if (asked && (now >= asked.until || wallAt(run, now) <= wallAt(asked.run, now) + 1)) asked = null;
		return asked?.run ?? run;
	}

	/** what this player hears, sees and feels @param {any} run @param {number | null} s @param {number} now */
	function tell(run, s, now) {
		const front = wallAt(run, now);
		const p = trackPoint(/** @type {any} */ (track), front);
		const gap = s === null ? Infinity : s - front;
		const f = s === null ? null : wallFeel(gap, cfg);
		wall.feel({
			gap: s === null ? 0 : Math.max(0, gap),
			on: s !== null,
			dark: f?.dark ?? 0,
			sound: f?.sound ?? 0,
			wind: f?.wind ?? 0,
			bits: f?.bits ?? 0,
			shake: deps.calm() ? 0 : f?.shake ?? 0,
			front: [p.x, heightAt(p.x, p.z), p.z],
			heading: (Math.atan2(p.dx, p.dz) * 180) / Math.PI
		});
	}

	/** once a frame */
	function tick() {
		const config = wall.config();
		if (!config) return;
		const now = deps.now();
		rebuild(config, now);
		if (!track) return wall.feel(null);
		const held = deps.held();
		const { off } = wall.state();
		let run = asRun(wall.state().run);

		const at = deps.me();
		const mine = at ? progress('', at, now) : null;
		/** @type {number[]} */
		const all = mine?.ready ? [mine.s] : [];
		if (deps.isAuthority()) {
			for (const o of deps.others()) {
				const p = progress(o.id, o.at, now);
				if (!p.ready) continue;
				all.push(p.s);
				if (!run || off || held || wallAt(run, now) < p.s) under.delete(o.id);
				else if (!under.has(o.id)) under.set(o.id, now);
				else if (now - /** @type {number} */ (under.get(o.id)) > STUCK_MS) {
					under.delete(o.id);
					wall.back(setBack(run, now, p.s, cfg), true, o.id);
					run = asRun(wall.state().run);
				}
			}
		}
		for (const [id, p] of players) if (p.seen !== now) {
			players.delete(id);
			under.delete(id);
		}

		if (deps.isAuthority() && !off) {
			if (!players.size) {
				if (run) wall.run((run = null));
			} else if (!run) {
				const s = hunted(all, cfg);
				if (s !== null && !held) wall.run((run = startRun(now, s, cfg)));
			} else {
				const next = nextRun(run, now, held ? null : hunted(all, cfg), cfg);
				if (next) wall.run((run = next));
			}
		}
		if (!run || off) {
			again = 0;
			lastStart = asked = null;
			return wall.feel(null);
		}

		let s = mine?.ready ? mine.s : null;
		if (s !== null && !held && now >= deafUntil) {
			if (mine?.put && s - wallAt(run, now) < cfg.back) {
				// a crash or a Respawn put them back at a gate with the front close or already past it: room, nobody was caught
				deafUntil = now + DEAF_MS;
				giveRoom(s, false, run, now);
			} else if (wallAt(run, now) >= s) {
				deafUntil = now + DEAF_MS;
				const home = deps.restart() ? deps.me() : null;
				if (home) {
					s = progressOn(track, home[0], home[2]);
					players.set('', { at: [...home], s, since: now - SETTLE_MS, seen: now });
				}
				giveRoom(s, true, run, now);
			}
		}
		tell(seen(asRun(wall.state().run) ?? run, now), s, now);
	}

	return { tick, debug: () => ({ cfg, length: track?.total ?? 0, players: Object.fromEntries(players), again }) };
}
