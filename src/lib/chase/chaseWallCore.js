// The wall behind you, pure (imports nothing): a front that follows a path and hunts the players along it. A storm,
// smoke or an avalanche is the same rule with another look.
//
// SHARED as one small record, the RUN: where the front was on the path, when, and how fast it moves. Every device works
// out the same place from the session clock, so nothing streams and a late joiner sees it where it is. Only the
// authority writes a new run, and only when the speed has to change (nextRun answers null the rest of the time).

/** @typedef {{at: number, s: number, v: number}} WallRun  at = session ms, s = metres along the path, v = m/s (0 = it waits) */
/** @typedef {{points: number[][], cum: number[], total: number}} Track  the path from above: x and z only */
/** @typedef {ReturnType<typeof wallConfig>} WallConfig */

/** What reaches you from how far, as a share of `far`: you hear it, then it gets dark, then it blows, rains and shakes. */
export const WALL_KINDS = Object.freeze({
	storm: Object.freeze({ sound: 1.4, dark: 1, wind: 0.6, bits: 0.45, shake: 0.25 }),
	smoke: Object.freeze({ sound: 0.8, dark: 0.9, wind: 0.3, bits: 0.6, shake: 0.15 }),
	snow: Object.freeze({ sound: 1.6, dark: 0.4, wind: 0.5, bits: 0.5, shake: 1 })
});
export const WALL_DEFAULTS = Object.freeze({ kind: 'storm', speed: 30, start: 230, near: 45, far: 250, back: 190, wind: 14, mercy: 0, chase: 'last' });
/** What the card, a file and the AI tool may hold. Metres and m/s. */
export const WALL_LIMITS = Object.freeze({ speed: [0.5, 120], start: [0, 5000], near: [1, 1000], far: [5, 5000], back: [1, 5000], wind: [0, 60], mercy: [0, 0.9] });
export const MAX_TRACK_POINTS = 64;
/** the front never jumps: a new run is at least this long after the last (ms) and this different (m/s) */
const HOLD_MS = 1000;
/** the front stays a place, whatever a run from the wire says (m; the same number as asRun's) */
const MAX_S = 1e6;
/** a player before the start or past the end counts this far at most (m) */
export const TRACK_SLACK = 500;
const STEP = 1.5;

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const fin = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/** Settings in range; data from a peer or a file goes through here. @param {any} raw */
export function wallConfig(raw) {
	const n = (/** @type {'speed'|'start'|'near'|'far'|'back'|'wind'|'mercy'} */ k) => (fin(raw?.[k]) ? clamp(raw[k], WALL_LIMITS[k][0], WALL_LIMITS[k][1]) : WALL_DEFAULTS[k]);
	const near = n('near');
	return {
		kind: /** @type {keyof typeof WALL_KINDS} */ (Object.hasOwn(WALL_KINDS, String(raw?.kind)) ? raw.kind : WALL_DEFAULTS.kind),
		speed: n('speed'),
		start: n('start'),
		near,
		far: Math.max(n('far'), near * 1.5),
		back: n('back'),
		wind: n('wind'),
		/** how much it holds back right behind you: 0 = a slow player is taken, 0.75 = time to circle up with it at your tail */
		mercy: n('mercy'),
		/** whom it hunts: the last player (a group must stay together) or the first (a race) */
		chase: /** @type {'last'|'first'} */ (raw?.chase === 'first' ? 'first' : 'last')
	};
}

/** a run from the wire, or null when it is none @param {any} raw @returns {WallRun | null} */
export function asRun(raw) {
	if (!fin(raw?.at) || !fin(raw?.s) || !fin(raw?.v) || Math.abs(raw.s) > 1e6) return null;
	return { at: raw.at, s: raw.s, v: clamp(raw.v, 0, WALL_LIMITS.speed[1] * 2) };
}

/**
 * The path ready to use. Points closer than a centimetre from above are one point (a waterfall has no length here).
 * @param {any} points @returns {Track | null} null = no path
 */
export function makeTrack(points) {
	/** @type {number[][]} */
	const pts = [];
	const cum = [0];
	for (const p of Array.isArray(points) ? points.slice(0, MAX_TRACK_POINTS) : []) {
		if (!Array.isArray(p) || !fin(p[0]) || !fin(p[2])) continue;
		const last = pts[pts.length - 1];
		const len = last ? Math.hypot(p[0] - last[0], p[2] - last[1]) : 0;
		if (last && len < 0.01) continue;
		if (last) cum.push(cum[cum.length - 1] + len);
		pts.push([p[0], p[2]]);
	}
	return pts.length > 1 ? { points: pts, cum, total: cum[cum.length - 1] } : null;
}

/**
 * How far along the path a place is. `hint` = that player's last answer: only the path near it is looked at, so a
 * valley that bends back on itself does not throw a player a kilometre ahead.
 * Before the start and past the end it goes on straight (negative, or more than the whole length).
 * @param {Track} track @param {number} x @param {number} z @param {number | null} [hint]
 * @returns {number}
 */
export function progressOn(track, x, z, hint = null) {
	const { points, cum } = track;
	const last = points.length - 2;
	let best = Infinity;
	let at = 0;
	for (let i = 0; i <= last; i++) {
		if (hint !== null && (cum[i + 1] < hint - 150 || cum[i] > hint + 150) && !(i === 0 && hint < 0) && !(i === last && hint > cum[last + 1])) continue;
		const [ax, az] = points[i];
		const dx = points[i + 1][0] - ax;
		const dz = points[i + 1][1] - az;
		const len = cum[i + 1] - cum[i];
		const t = clamp(((x - ax) * dx + (z - az) * dz) / (len * len), i === 0 ? -Infinity : 0, i === last ? Infinity : 1);
		const off = Math.hypot(ax + dx * t - x, az + dz * t - z);
		if (off < best) {
			best = off;
			at = cum[i] + t * len;
		}
	}
	return best === Infinity ? progressOn(track, x, z) : at;
}

/**
 * Where the front stands and which way it goes. @param {Track} track @param {number} s
 * @returns {{x: number, z: number, dx: number, dz: number}} a place and a unit direction, from above
 */
export function trackPoint(track, s) {
	const { points, cum } = track;
	let i = 0;
	while (i < points.length - 2 && cum[i + 1] < s) i++;
	const len = cum[i + 1] - cum[i];
	const dx = (points[i + 1][0] - points[i][0]) / len;
	const dz = (points[i + 1][1] - points[i][1]) / len;
	const on = s - cum[i];
	return { x: points[i][0] + dx * on, z: points[i][1] + dz * on, dx, dz };
}

/** the front at a moment of the session clock, metres along the path @param {WallRun} run @param {number} now ms */
export const wallAt = (run, now) => Math.min(MAX_S, run.s + (run.v * Math.max(0, now - run.at)) / 1000);

/** the first run of a round, `start` metres behind the players @param {number} now @param {number} s where they stand @param {WallConfig} cfg @returns {WallRun} */
export const startRun = (now, s, cfg) => ({ at: now, s: s - cfg.start, v: cfg.speed });

/**
 * How fast it hunts at a distance: a little slower when it is close (a beginner can get away; with `mercy` it holds back
 * more the closer it is), faster when it is far behind (a good player still hears it). Its own speed is what it has
 * halfway between.
 * @param {number} gap metres from the front to the player it hunts @param {WallConfig} cfg
 */
export function huntSpeed(gap, cfg) {
	if (gap < cfg.near) return cfg.speed * 0.8 * (1 - cfg.mercy * (1 - Math.max(0, gap) / cfg.near));
	const k = (gap - cfg.near) / (cfg.far - cfg.near);
	return cfg.speed * (k < 0.5 ? 0.8 + 0.4 * k : 1 + 0.6 * (Math.min(k, 1.5) - 0.5));
}

/** which player it hunts now @param {number[]} progress of everybody still flying @param {WallConfig} cfg @returns {number | null} */
export const hunted = (progress, cfg) => (progress.length ? (cfg.chase === 'first' ? Math.max(...progress) : Math.min(...progress)) : null);

/**
 * The authority's question, every frame if it likes: is a new run needed? Null = keep the one there is.
 * @param {WallRun} run @param {number} now @param {number | null} s the hunted player's progress, null = nobody flies: it waits
 * @param {WallConfig} cfg @returns {WallRun | null}
 */
export function nextRun(run, now, s, cfg) {
	const here = wallAt(run, now);
	// a run stamped in the future would wait for ever (and hold every later run back): it starts now
	if (run.at > now + HOLD_MS) return { at: now, s: run.s, v: run.v };
	if (s === null) return run.v === 0 ? null : { at: now, s: here, v: 0 };
	const v = Math.round(huntSpeed(s - here, cfg) * 2) / 2;
	if (run.v > 0 && (now - run.at < HOLD_MS || Math.abs(v - run.v) < STEP)) return null;
	return v === run.v ? null : { at: now, s: here, v };
}

/** it took somebody, or a player starts again at a gate: the front goes back so there is room. Never forward.
 * `again` = how often this player already started from this very gate: each time gives half as much room again (up to
 * four times), so a gate before a long climb is never the end of a flight.
 * @param {WallRun} run @param {number} now @param {number} s where that player starts again @param {WallConfig} cfg
 * @param {number} [again] @returns {WallRun} */
export function setBack(run, now, s, cfg, again = 0) {
	const room = cfg.back * Math.min(4, 1 + 0.5 * Math.max(0, again));
	return { at: now, s: Math.min(wallAt(run, now), s - room), v: huntSpeed(Math.min(room, cfg.far), cfg) };
}

const near01 = (/** @type {number} */ gap, /** @type {number} */ reach) => {
	const t = clamp(1 - gap / Math.max(reach, 1e-3), 0, 1);
	return t * t * (3 - 2 * t);
};

/**
 * What a player feels at this distance, each 0..1: the look, the sound and the wind of the scene read these.
 * `wind` is in m/s, blowing the way the front goes. `caught` = it is over you.
 * @param {number} gap @param {WallConfig} cfg
 */
export function wallFeel(gap, cfg) {
	const k = WALL_KINDS[cfg.kind];
	const at = (/** @type {number} */ share) => near01(gap, cfg.far * share);
	return { sound: at(k.sound), dark: at(k.dark), wind: at(k.wind) * cfg.wind, bits: at(k.bits), shake: at(k.shake), caught: gap <= 0 };
}
