// Watches the rounds of any game and files this device's best (roundBest.js holds the rules).
// Loaded by HudLayer when the first round is played.
//
// Two clocks, one answer: a kit round says itself how it ended and how long it took (intro and pauses
// out); a game on plain game states (Set Game State nodes, HUD buttons) uses the shared round stamp.
// In a race each player keeps their OWN finish time, not the winner's.

import { get } from 'svelte/store';
import { gameState } from './gameState.js';
import { gameIdentity } from './gameIdentity.js';
import { currentGameId } from './gameSettings.js';
import { gameFeelOn } from './gameFeel.js';
import { readStored, writeStored } from './gameStorage.js';
import { playStateOf } from './play/playStatsCore.js';
import { kit } from './kit/runtime.js';
import { roundCard } from './hudDocs.js';
import { bestKeyOf, judgeRound, resultFacts, resultLines, resultWanted, roundResult } from './roundBest.js';

/** the kit's last score and end events travel beside the game state, not in it: let them land */
const SETTLE_MS = 250;

/** @param {string} sceneLevel */
function currentKey(sceneLevel) {
	const levels = /** @type {any} */ (kit).impls?.levels;
	const level = levels?.current?.() || sceneLevel;
	return bestKeyOf(get(gameIdentity)?.gameId || currentGameId(), String(level));
}

/** the round's score: the kit's shared one, else a game variable called score @param {any} g */
function scoreOf(g) {
	const total = Number(/** @type {any} */ (kit).impls?.score?.total?.()) || 0;
	if (total) return total;
	const name = Object.keys(g?.vars ?? {}).find((k) => k.toLowerCase() === 'score');
	return name ? g.vars[name] : 0;
}

/** @param {import('./roundBest.js').RoundResult | null} r */
function publish(r) {
	roundResult.set(r);
	roundCard.set(r ? { lines: resultLines(r), facts: resultFacts(r) ?? {}, wanted: resultWanted } : null);
}

/** @type {(() => void) | null} */
let stopRunning = null;

/**
 * Idempotent; returns a stop function.
 * @param {() => string} [sceneLevel] the open level's name, for a game whose levels are scene files
 */
export function startRoundBest(sceneLevel = () => '') {
	if (stopRunning) return stopRunning;
	/** the round this device is playing @type {{round: number, played: boolean, pausedAt: number} | null} */
	let live = null;
	/** how the kit says it ended @type {{won: boolean, reason: string, seconds: number} | null} */
	let kitEnd = null;
	/** @type {any} */
	let timer = 0;

	/** @param {any} g @param {{round: number, pausedAt: number}} was @param {string} key */
	const finish = (g, was, key) => {
		const now = get(gameState);
		if (now.state !== 'over' || now.round !== g.round) return; // already in the next round
		let won = kitEnd ? kitEnd.won : playStateOf(g) === 'won';
		// a pause still open when the round ended never reached pausedMs
		const paused = (g.pausedMs || 0) + (was.pausedAt ? Math.max(0, g.changedAt - was.pausedAt) : 0);
		let time = kitEnd ? kitEnd.seconds : g.startedAt ? (g.changedAt - g.startedAt - paused) / 1000 : 0;
		const race = /** @type {any} */ (kit).impls?.race;
		if (race?.extra?.ids?.().length) {
			won = race.finished();
			time = race.time();
		}
		const { result, row } = judgeRound({ round: g.round, won, byClock: kitEnd?.reason === 'time', time, score: scoreOf(now) }, readStored(key, null));
		if (row) writeStored(key, row);
		publish(result);
	};

	const offs = [
		gameState.subscribe((g) => {
			if (g.state === 'playing' || g.state === 'paused') {
				if (!live || live.round !== g.round) {
					live = { round: g.round, played: false, pausedAt: 0 };
					kitEnd = null;
					clearTimeout(timer);
					publish(null);
				}
				live.pausedAt = g.state === 'paused' ? g.pausedAt : 0;
				if (get(gameFeelOn)) live.played = true;
				return;
			}
			const was = live;
			live = null;
			// over: only a round this device saw running and played counts (no late joiner, no onlooker)
			if (g.state === 'over' && was?.played && was.round === g.round) {
				const key = currentKey(sceneLevel());
				clearTimeout(timer);
				timer = setTimeout(() => finish(g, was, key), SETTLE_MS);
			} else if (g.state !== 'over') publish(null);
		}),
		gameFeelOn.subscribe((on) => {
			if (on && live) live.played = true;
		}),
		kit.on('round.won', (/** @type {any} */ e) => void (kitEnd = { won: true, reason: String(e?.reason ?? ''), seconds: Number(e?.seconds) || 0 })),
		kit.on('round.lost', (/** @type {any} */ e) => void (kitEnd = { won: false, reason: String(e?.reason ?? ''), seconds: Number(e?.seconds) || 0 }))
	];
	stopRunning = () => {
		clearTimeout(timer);
		for (const off of offs) if (typeof off === 'function') off();
		publish(null);
		stopRunning = null;
	};
	return stopRunning;
}
