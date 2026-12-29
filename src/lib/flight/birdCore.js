// The bird as others see it, and its clips: which clip a moment of flight plays, and a peer's lean and tricks read back
// from the camera stream (place, nose, heading) plus ONE small number (`wings`). Pure: no app, no three.
/** what the wings do, as the camera message says it (0 or absent = not flying) */
export const WINGS = Object.freeze({ glide: 1, beat: 2, dive: 3, rollRight: 4, rollLeft: 5, loop: 6 });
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

/** @typedef {{t: number, left: number, work: boolean}} Rhythm t = s since the last beat; left = s of the burst still to come */
/** @returns {Rhythm} */
export const newRhythm = () => ({ t: 0, left: 0, work: false });

/**
 * What the wings do this frame, with the beats nobody asked for. The flyer's own screen decides and sends the answer with its
 * camera message, so all others see the same beats.
 * @param {Rhythm} r @param {import('./flightCore.js').Flight | null} f @param {{cruise: number}} cfg @param {number} dt
 */
export function rhythmStep(r, f, cfg, dt) {
	const asked = wingsOf(f);
	if (!f || asked !== WINGS.glide) {
		Object.assign(r, { t: 0, left: 0 });
		return asked;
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
	return WINGS.glide;
}

/**
 * A model's clips for the three states, found by their names. A state without one glides; a model with one clip plays it.
 * @param {string[]} names @returns {{glide: string, beat: string, dive: string}}
 */
export function birdClips(names) {
	const find = (/** @type {RegExp} */ re) => names.find((n) => re.test(n)) ?? '';
	const beat = find(/beat|flap|fly/i);
	const dive = find(/dive|diving|swoop|stoop|tuck/i);
	const glide = find(/glid|soar|hover|idle/i) || names.find((n) => n !== beat && n !== dive) || beat || dive;
	return { glide, beat: beat || glide, dive: dive || glide };
}

/** @typedef {{w: Record<string, number>, hold: number}} BirdBlend */
/** @returns {BirdBlend} */
export const newBlend = () => ({ w: {}, hold: 0 });

/**
 * The clip weights of this frame, eased. A roll folds the wings like a dive.
 * @param {BirdBlend} b @param {number} wings @param {{glide: string, beat: string, dive: string}} clips @param {number} dt
 */
export function blendStep(b, wings, clips, dt) {
	b.hold = wings === WINGS.beat ? BEAT_HOLD : Math.max(0, b.hold - dt);
	const folded = wings === WINGS.dive || wings === WINGS.rollLeft || wings === WINGS.rollRight;
	if (folded) b.hold = 0;
	const want = folded ? clips.dive : b.hold > 0 ? clips.beat : clips.glide;
	const first = !Object.keys(b.w).length;
	const k = first ? 1 : 1 - Math.exp(-dt * 12);
	for (const name of new Set([clips.glide, clips.beat, clips.dive])) {
		const to = name === want ? 1 : 0;
		const next = (b.w[name] ?? 0) + (to - (b.w[name] ?? 0)) * k;
		b.w[name] = Math.abs(next - to) < 0.004 ? to : next;
	}
	return b.w;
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
		if (seen.wings >= WINGS.rollRight) s.t = 0;
	}
	let roll = -s.bank;
	let pitch = s.pitch;
	const loop = s.wings === WINGS.loop;
	if (s.t < 1 && s.wings >= WINGS.rollRight) {
		s.t = Math.min(1, s.t + dt / (loop ? 1.8 : cfg.rollTime));
		if (loop) pitch += 2 * Math.PI * s.t;
		else roll -= (s.wings === WINGS.rollLeft ? -1 : 1) * 2 * Math.PI * smooth(s.t);
	}
	return { at: s.at, yaw: s.yaw, pitch, roll };
}
