// The BEST of a round on THIS device, for any game: the time of a won round (lower is better) and the
// score (higher is better), per game and level. Pure rules plus the one store the finish card, the
// headset and the AI's game view read. roundBestRuntime.js watches the rounds (loaded on the first one).
//
// LOCAL: kept in this browser only, never replicated, never in a scene file, never uploaded.

import { writable } from 'svelte/store';
import { formatClock } from './gameValueFormat.js';

/** @typedef {{time?: number, score?: number}} BestRow */
/** @typedef {{round: number, won: boolean, time: number | null, bestTime: number | null, newTime: boolean,
 *   score: number | null, bestScore: number | null, newScore: boolean}} RoundResult */

/** the round that just ended, null while playing or with nothing to say @type {import('svelte/store').Writable<RoundResult | null>} */
export const roundResult = writable(null);

/** @param {any} v @returns {number | null} a number above zero */
const above = (v) => {
	const n = Number(v);
	return Number.isFinite(n) && n > 0 ? n : null;
};

/** @param {string} game @param {string} level */
export function bestKeyOf(game, level) {
	return 'tp:best:' + encodeURIComponent(game || 'untitled') + ':' + encodeURIComponent(level || '');
}

/**
 * Judge one finished round against what this device holds.
 * A lost round has no time (losing fast is no record), nor has a round won by the clock running out
 * (`byClock`: every such win takes the same time).
 * @param {{round?: number, won: boolean, byClock?: boolean, time?: any, score?: any}} end @param {any} held
 * @returns {{result: RoundResult | null, row: BestRow | null}} row = what to store, null = nothing new
 */
export function judgeRound(end, held) {
	const time = end.won && !end.byClock ? above(Math.round((Number(end.time) || 0) * 100) / 100) : null;
	const score = above(end.score);
	const hadTime = above(held?.time);
	const hadScore = above(held?.score);
	const newTime = time !== null && (hadTime === null || time < hadTime);
	const newScore = score !== null && (hadScore === null || score > hadScore);
	const bestTime = newTime ? time : hadTime;
	const bestScore = newScore ? score : hadScore;
	if (time === null && score === null) return { result: null, row: null };
	/** @type {BestRow} */
	const row = {};
	if (bestTime !== null) row.time = bestTime;
	if (bestScore !== null) row.score = bestScore;
	return {
		result: { round: Number(end.round) || 0, won: end.won === true, time, bestTime: time === null ? null : bestTime, newTime, score, bestScore: score === null ? null : bestScore, newScore },
		row: newTime || newScore ? row : null
	};
}

/** a score as a person reads it @param {number} n */
const scoreText = (n) => String(Math.round(n * 100) / 100);

/**
 * What the card says, one row per measure.
 * @param {RoundResult | null} r @returns {{label: string, value: string, best: string, isNew: boolean}[]}
 */
export function resultRows(r) {
	const rows = [];
	if (r && r.time !== null) rows.push({ label: 'Time', value: formatClock(r.time, 2), best: formatClock(r.bestTime ?? r.time, 2), isNew: r.newTime });
	if (r && r.score !== null) rows.push({ label: 'Score', value: scoreText(r.score), best: scoreText(r.bestScore ?? r.score), isNew: r.newScore });
	return rows;
}

/** the same as short lines (the headset's wrist card and band) @param {RoundResult | null} r @returns {string[]} */
export function resultLines(r) {
	return resultRows(r).map((x) => `${x.label} ${x.value} · ${x.isNew ? 'New best!' : 'Best ' + x.best}`);
}

/** the same for the AI's read-only game view, null with no result @param {RoundResult | null} r */
export function resultFacts(r) {
	if (!r) return null;
	return {
		...(r.time !== null ? { time: r.time, bestTime: r.bestTime, newBestTime: r.newTime } : {}),
		...(r.score !== null ? { score: r.score, bestScore: r.bestScore, newBestScore: r.newScore } : {})
	};
}

/**
 * Does the card belong on what is shown now? On a finish screen (bound to `over`) unless its author
 * turned it off or wrote a best of their own there; and in a game whose HUD has no finish screen.
 * A game that draws its own screens (no state-bound HUD) is left alone.
 * @param {any[]} screens the visible screens @param {Record<string, any>} docs every HUD document
 * @param {Record<string, any>} runtime the live HUD values
 */
export function resultWanted(screens, docs, runtime) {
	const over = screens.filter((s) => s?.showWhile === 'over');
	if (over.length)
		return !over.some(
			(s) => s.showBest === false || (s.elements ?? []).some((/** @type {any} */ el) => /\bbest\b.*\d/i.test(String(runtime?.[el.id]?.text ?? el.label ?? '')))
		);
	const all = Object.values(docs ?? {}).flatMap((d) => (Array.isArray(d?.screens) ? d.screens : []));
	return all.some((s) => s?.showWhile) && !all.some((s) => s?.showWhile === 'over');
}

/**
 * Where the card goes: under the finish screen's elements, else above them, else at the bottom edge.
 * Centred; `boxes` are the elements on screen, in page pixels.
 * @param {{left: number, top: number, right: number, bottom: number}[]} boxes
 * @param {number} vw @param {number} vh @param {number} w @param {number} h @returns {number} the card's top
 */
export function resultTop(boxes, vw, vh, w, h) {
	const gap = 12;
	const left = (vw - w) / 2;
	// only what stands in the card's own column can be covered by it; a full-screen backdrop is no obstacle
	const column = boxes.filter((b) => b.right > left && b.left < left + w && b.bottom - b.top < vh * 0.9);
	const free = (/** @type {number} */ top) => top >= gap && top + h <= vh - gap && !column.some((b) => b.bottom > top && b.top < top + h);
	const spots = [...column.map((b) => b.bottom + gap).sort((a, b) => a - b), ...column.map((b) => b.top - gap - h).sort((a, b) => b - a)];
	if (!column.length) return Math.round((vh - h) / 2);
	const middle = (vh - h) / 2;
	const best = spots.filter(free).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
	return Math.round(best ?? Math.max(gap, vh - h - gap));
}
