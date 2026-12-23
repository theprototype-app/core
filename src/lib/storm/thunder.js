// THUNDER, made here (no sound file): a sharp crack when it is close, then a rolling rumble that gets duller, softer and
// longer with distance. One looped noise buffer, on the `sfx` bus, so the player's own Sound effects switch rules it.
import { ensureAudioContext, resumeAudio, bus } from '../audioEngine.js';
import { showCaption } from '../captions.js';
import { thunderFor, rng } from './stormCore.js';

/** @type {AudioBuffer | null} */
let noise = null;

/** six seconds of brown noise (left) and white noise (right) @param {AudioContext} ctx */
function noiseOf(ctx) {
	if (noise && noise.sampleRate === ctx.sampleRate) return noise;
	const n = ctx.sampleRate * 6;
	noise = ctx.createBuffer(2, n, ctx.sampleRate);
	const brown = noise.getChannelData(0), white = noise.getChannelData(1), r = rng(77);
	let v = 0;
	for (let i = 0; i < n; i++) {
		const w = r() * 2 - 1;
		white[i] = w;
		v = (v + 0.02 * w) / 1.02;
		brown[i] = v * 3.5;
	}
	// no click where it loops
	const fade = Math.floor(ctx.sampleRate / 20);
	for (let i = 0; i < fade; i++) brown[n - fade + i] = brown[n - fade + i] * (1 - i / fade) + brown[i] * (i / fade);
	return noise;
}

/** when the voices still sounding end (audio clock) @type {number[]} */
let voices = [];
let lastAt = -1;
const MAX_VOICES = 4;

/**
 * @param {number} metres from this listener @param {number} level 0..1
 * @param {{x: number, z: number, seed: number}} strike @param {any} camera
 * @returns {boolean} was anything played
 */
export function playThunder(metres, level, strike, camera) {
	const t = thunderFor(metres);
	const loud = level * t.gain;
	if (!(loud > 0.01)) return false;
	showCaption({ text: metres > 1800 ? 'Distant thunder' : 'Thunder', source: 'storm', seconds: 3 });
	let ctx;
	try {
		ctx = ensureAudioContext();
	} catch {
		return false;
	}
	resumeAudio();
	// before the first tap the audio clock stands still: everything queued now would go off together later
	if (ctx.state !== 'running') return false;
	const at = ctx.currentTime + 0.01;
	voices = voices.filter((end) => end > at);
	if (voices.length >= MAX_VOICES || (lastAt >= 0 && at - lastAt < 0.15)) return false;
	voices.push(at + t.seconds);
	lastAt = at;
	const buffer = noiseOf(ctx), r = rng(strike.seed ^ 0x7e1);
	const out = ctx.createGain();
	out.gain.value = Math.min(0.9, loud);
	// left or right of where this listener looks
	const m = camera?.matrixWorld?.elements;
	const dx = m ? strike.x - m[12] : 0, dz = m ? strike.z - m[14] : 0, len = Math.hypot(dx, dz) || 1;
	const pan = ctx.createStereoPanner?.();
	if (pan && m) {
		pan.pan.value = Math.max(-0.7, Math.min(0.7, ((dx * m[0] + dz * m[2]) / len) * 0.7));
		out.connect(pan).connect(bus('sfx'));
	} else out.connect(bus('sfx'));

	const src = ctx.createBufferSource();
	src.buffer = buffer;
	src.loop = true;
	const left = ctx.createChannelSplitter(2);
	const low = ctx.createBiquadFilter();
	low.type = 'lowpass';
	low.frequency.setValueAtTime(Math.min(t.cutoff, 1400), at);
	low.frequency.exponentialRampToValueAtTime(Math.max(60, Math.min(t.cutoff, 1400) * 0.18), at + t.seconds);
	const roll = ctx.createGain();
	// a few swells, each lower than the last: the far ends of the channel arriving late
	roll.gain.setValueAtTime(0.0001, at);
	const rolls = 3 + Math.floor(r() * 4);
	for (let i = 0; i < rolls; i++) {
		const when = at + ((i + 0.25 + 0.5 * r()) / rolls) * t.seconds * 0.75;
		roll.gain.linearRampToValueAtTime((1 - i / (rolls + 1)) * (0.6 + 0.4 * r()), when);
		roll.gain.linearRampToValueAtTime((1 - i / rolls) * 0.3 + 0.02, when + (t.seconds / rolls) * 0.4);
	}
	roll.gain.linearRampToValueAtTime(0.0001, at + t.seconds);
	src.connect(left);
	left.connect(low, 0);
	low.connect(roll).connect(out);
	if (t.crack > 0.02) {
		const high = ctx.createBiquadFilter();
		high.type = 'bandpass';
		high.frequency.value = Math.min(t.cutoff, 2600);
		high.Q.value = 0.4;
		const crack = ctx.createGain();
		crack.gain.setValueAtTime(0.0001, at);
		for (let i = 0, when = at + 0.004; i < 4; i++, when += 0.03 + 0.05 * r()) {
			crack.gain.linearRampToValueAtTime(t.crack * (0.5 + 0.3 * r()), when);
			crack.gain.exponentialRampToValueAtTime(0.02, when + 0.028);
		}
		crack.gain.exponentialRampToValueAtTime(0.0001, at + 0.6);
		left.connect(high, 1);
		high.connect(crack).connect(out);
	}
	src.start(at, r() * 5);
	src.stop(at + t.seconds + 0.1);
	src.onended = () => {
		src.disconnect();
		out.disconnect();
		pan?.disconnect();
	};
	return true;
}
