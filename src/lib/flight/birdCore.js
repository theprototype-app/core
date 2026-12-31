// The bird as others see it, and its clips: which clip a moment of flight plays, and a peer's lean and tricks read back
// from the camera stream (place, nose, heading) plus ONE small number (`wings`). Pure: no app, no three.
/** what the wings do, as the camera message says it (0 or absent = not flying) */
export const WINGS = Object.freeze({ glide: 1, beat: 2, dive: 3, rollRight: 4, rollLeft: 5, loop: 6, flare: 7 });
/** a roll or a loop: it starts a turn of the whole bird */
const isTrick = (/** @type {number} */ w) => w >= WINGS.rollRight && w <= WINGS.loop;
/** the wings open wide this long (s) at the bottom of a dive */
const OPEN = 0.9;
/** a beat keeps the wings going this long (s), so one beat after another is one movement */
const BEAT_HOLD = 0.35;
/** An eagle glides for long and works its wings only when it must: a few quick beats, a short rest, again, while it climbs or is slow;
 * in a level glide a few beats after LONG s. A picture only: the flight itself does not change. BURST = twice the Beat clip of
 * our eagle (4 beats), REST = the glide between two bursts of a climb. */
const BURST = 1.68;
const REST = 1.1;
const LONG = 8;
/** m/s up, and share of the cruise speed, where the work begins; it ends at a little less, so it does not flicker */
const CLIMB = 1.5;
const SLOW = 0.72;
/** a peer farther than this (m) from where it was drawn was put there: no gliding over */
const PUT = 12;
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
const smooth = (/** @type {number} */ t) => t * t * (3 - 2 * t);
/** the short way round @param {number} a */
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** @param {import('./flightCore.js').Flight | null} f */
export function wingsOf(f) {
	if (!f) return 0;
	if (f.trick?.kind === 'roll') return f.trick.dir < 0 ? WINGS.rollLeft : WINGS.rollRight;
	if (f.trick?.kind === 'loop') return WINGS.loop;
	return f.tuck > 0.4 ? WINGS.dive : f.beat >= 0 ? WINGS.beat : WINGS.glide;
}

/** @typedef {{t: number, left: number, work: boolean, open: number}} Rhythm t = s since the last beat; left = s of the burst still to come; open = s the wings stay wide open after a dive */
/** @returns {Rhythm} */
export const newRhythm = () => ({ t: 0, left: 0, work: false, open: 0 });

/**
 * What the wings do this frame, with the beats nobody asked for. The flyer's own screen decides and sends the answer with its
 * camera message, so all others see the same beats.
 * @param {Rhythm} r @param {import('./flightCore.js').Flight | null} f @param {{cruise: number}} cfg @param {number} dt
 */
export function rhythmStep(r, f, cfg, dt) {
	const asked = wingsOf(f);
	if (!f || asked !== WINGS.glide) {
		Object.assign(r, { t: 0, left: 0, open: asked === WINGS.dive ? OPEN : 0 });
		return asked;
	}
	if (r.open > 0) {
		r.open -= dt;
		return WINGS.flare;
	}
	const k = r.work ? 0.6 : 1;
	r.work = f.speed * Math.sin(f.pitch) > CLIMB * k || f.speed < cfg.cruise * (r.work ? SLOW + 0.08 : SLOW);
	if (r.left > 0) {
		r.left -= dt;
		r.t = 0;
		return WINGS.beat;
	}
	r.t += dt;
	if (r.t > (r.work ? REST : LONG)) r.left = BURST;
	return f.speed < cfg.cruise * SLOW ? WINGS.flare : WINGS.glide;
}

/**
 * A model's clips for the four states, found by their names. A state without one glides; a model with one clip plays it.
 * @param {string[]} names @returns {{glide: string, beat: string, dive: string, flare: string, fold: string}} fold = '' without one
 */
export function birdClips(names) {
	const find = (/** @type {RegExp} */ re) => names.find((n) => re.test(n)) ?? '';
	const beat = find(/beat|flap|fly/i);
	const dive = find(/dive|diving|swoop|stoop|tuck/i);
	const flare = find(/flare|brake|landing/i);
	const fold = find(/fold/i);
	const glide = find(/glid|soar|hover|idle/i) || names.find((n) => n !== beat && n !== dive && n !== flare && n !== fold) || beat || dive || flare;
	return { glide, beat: beat || glide, dive: dive || glide, flare: flare || glide, fold: dive ? fold : '' };
}

/** the wings go into the dive in FOLD s and out of it in UNFOLD s; a roll folds them quickly */
const FOLD = 0.45;
const UNFOLD = 0.5;
const SNAP = 0.18;

/** @typedef {{w: Record<string, number>, open: Record<string, number>, fold: number, hold: number}} BirdBlend w = the clip weights to play; open = the shares of the open-winged states; fold = 0 open .. 1 folded */
/** @returns {BirdBlend} */
export const newBlend = () => ({ w: {}, open: {}, fold: 0, hold: 0 });

/**
 * The clip weights of this frame. The open states ease into each other. The fold runs at an even pace and by way of the half
 * folded clip, if the model has one: the wrists first, the hands after them. A roll folds the wings like a dive.
 * @param {BirdBlend} b @param {number} wings @param {{glide: string, beat: string, dive: string, flare: string, fold?: string}} clips @param {number} dt
 */
export function blendStep(b, wings, clips, dt) {
	b.hold = wings === WINGS.beat ? BEAT_HOLD : Math.max(0, b.hold - dt);
	const roll = wings === WINGS.rollLeft || wings === WINGS.rollRight;
	const folded = wings === WINGS.dive || roll;
	if (folded) b.hold = 0;
	const first = !Object.keys(b.w).length;
	const to = folded ? 1 : 0;
	const step = first ? 1 : dt / (roll ? SNAP : folded ? FOLD : UNFOLD);
	b.fold = clamp(b.fold + clamp(to - b.fold, -step, step), 0, 1);
	const want = wings === WINGS.flare ? 'flare' : b.hold > 0 ? 'beat' : 'glide';
	const k = first ? 1 : 1 - Math.exp(-dt * 12);
	const f = smooth(b.fold);
	const half = clips.fold ? 2 * f * (1 - f) : 0;
	const dive = clips.fold ? f * f : f;
	/** @type {Record<string, number>} */
	const w = {};
	const add = (/** @type {string} */ name, /** @type {number} */ v) => void (w[name] = (w[name] ?? 0) + v);
	for (const state of /** @type {const} */ (['glide', 'beat', 'flare'])) {
		const goal = state === want ? 1 : 0;
		// while the wings are folded nobody sees the change: the open state is ready when they open
		const next = (b.open[state] ?? 0) + (goal - (b.open[state] ?? 0)) * (b.fold === 1 ? 1 : k);
		b.open[state] = Math.abs(next - goal) < 0.004 ? goal : next;
		add(clips[state], b.open[state] * (1 - half - dive));
	}
	add(clips.dive, dive);
	if (clips.fold) add(clips.fold, half);
	return (b.w = w);
}

/** @typedef {{at: number[], yaw: number, pitch: number, bank: number, wings: number, t: number}} PeerBird */
/** @param {number[]} at @param {number} yaw @param {number} pitch @returns {PeerBird} */
export const newPeerBird = (at, yaw, pitch) => ({ at: [...at], yaw, pitch, bank: 0, wings: 0, t: 1 });

/**
 * A peer's bird between two camera messages: eased place and heading, the lean its turn needs, its roll or loop.
 * @param {PeerBird} s @param {{at: number[], yaw: number, pitch: number, wings: number}} seen
 * @param {{turnRate: number, rollTime: number}} cfg @param {number} dt
 * @returns {{at: number[], yaw: number, pitch: number, roll: number}}
 */
export function peerBirdStep(s, seen, cfg, dt) {
	const d = [seen.at[0] - s.at[0], seen.at[1] - s.at[1], seen.at[2] - s.at[2]];
	if (Math.hypot(d[0], d[1], d[2]) > PUT) Object.assign(s, newPeerBird(seen.at, seen.yaw, seen.pitch), { wings: s.wings });
	else {
		const k = 1 - Math.exp(-dt * 10);
		for (let i = 0; i < 3; i++) s.at[i] += d[i] * k;
		const turn = wrap(seen.yaw - s.yaw) * k;
		s.yaw = wrap(s.yaw + turn);
		s.pitch += (seen.pitch - s.pitch) * k;
		// flightCore turns by sin(bank) * turnRate: read the lean back from the turn
		if (dt > 0) s.bank += (Math.asin(clamp(-turn / dt / cfg.turnRate, -0.95, 0.95)) - s.bank) * (1 - Math.exp(-dt * 5));
	}
	if (seen.wings !== s.wings) {
		s.wings = seen.wings;
		if (isTrick(seen.wings)) s.t = 0;
	}
	let roll = -s.bank;
	let pitch = s.pitch;
	const loop = s.wings === WINGS.loop;
	if (s.t < 1 && isTrick(s.wings)) {
		s.t = Math.min(1, s.t + dt / (loop ? 1.8 : cfg.rollTime));
		if (loop) pitch += 2 * Math.PI * s.t;
		else roll -= (s.wings === WINGS.rollLeft ? -1 : 1) * 2 * Math.PI * smooth(s.t);
	}
	return { at: s.at, yaw: s.yaw, pitch, roll };
}
