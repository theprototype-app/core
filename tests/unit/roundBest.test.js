// This device's best per game and level: the rules (roundBest.js) and the watcher on the real stores.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { bestKeyOf, judgeRound, resultFacts, resultLines, resultTop, resultWanted, roundResult } from '../../src/lib/roundBest.js';

describe('judgeRound', () => {
	it('time: lower is better, score: higher is better', () => {
		const a = judgeRound({ won: true, time: 80.104, score: 5 }, { time: 90, score: 9 });
		expect(a.result).toMatchObject({ time: 80.1, bestTime: 80.1, newTime: true, score: 5, bestScore: 9, newScore: false });
		expect(a.row).toEqual({ time: 80.1, score: 9 });
		const b = judgeRound({ won: true, time: 95, score: 12 }, { time: 90, score: 9 });
		expect(b.result).toMatchObject({ bestTime: 90, newTime: false, bestScore: 12, newScore: true });
		expect(b.row).toEqual({ time: 90, score: 12 });
	});
	it('an equal result is no new best and writes nothing', () => {
		const r = judgeRound({ won: true, time: 90, score: 9 }, { time: 90, score: 9 });
		expect([r.row, r.result?.newTime, r.result?.newScore]).toEqual([null, false, false]);
	});
	it('a lost round and a win by the clock file no time, but keep the score', () => {
		expect(judgeRound({ won: false, time: 3, score: 4 }, null)).toMatchObject({ result: { time: null, newScore: true }, row: { score: 4 } });
		expect(judgeRound({ won: true, byClock: true, time: 60 }, null)).toEqual({ result: null, row: null });
	});
	it('the stored time survives a round with only a score', () => {
		expect(judgeRound({ won: false, score: 7 }, { time: 30, score: 2 }).row).toEqual({ time: 30, score: 7 });
	});
	it('a broken stored row is no record', () => {
		expect(judgeRound({ won: true, time: 10 }, { time: 'x', score: -4 }).row).toEqual({ time: 10 });
		expect(judgeRound({ won: true, time: 10 }, 'nonsense').row).toEqual({ time: 10 });
	});
});

describe('what it says', () => {
	const r = judgeRound({ round: 2, won: true, time: 80.1, score: 5 }, { time: 90, score: 9 }).result;
	it('lines and facts', () => {
		expect(resultLines(r)).toEqual(['Time 1:20.10 · New best!', 'Score 5 · Best 9']);
		expect(resultFacts(r)).toEqual({ time: 80.1, bestTime: 80.1, newBestTime: true, score: 5, bestScore: 9, newBestScore: false });
		expect(resultFacts(null)).toBe(null);
	});
	it('games and levels stay apart', () => {
		expect(new Set([bestKeyOf('a', ''), bestKeyOf('a', '1'), bestKeyOf('a:1', ''), bestKeyOf('b', '1')]).size).toBe(4);
	});
});

describe('where it shows', () => {
	const over = { id: 'o', showWhile: 'over', elements: [{ id: 't', label: 'You win' }] };
	const docs = { scene: { screens: [over] } };
	it('on a finish screen, unless it is off or the author shows a best', () => {
		expect(resultWanted([over], docs, {})).toBe(true);
		expect(resultWanted([{ ...over, showBest: false }], docs, {})).toBe(false);
		expect(resultWanted([over], docs, { t: { text: 'Best 0:41' } })).toBe(false);
		expect(resultWanted([over], docs, { t: { text: 'Do your best!' } })).toBe(true);
	});
	it('in a HUD game without a finish screen, never over a game that draws its own', () => {
		const play = { id: 'p', showWhile: 'playing', elements: [] };
		expect(resultWanted([], { scene: { screens: [play] } }, {})).toBe(true);
		expect(resultWanted([], docs, {})).toBe(false);
		expect(resultWanted([], {}, {})).toBe(false);
	});
	it('clear of the elements: under them, above them, else at the edge', () => {
		const box = (/** @type {number} */ top, /** @type {number} */ bottom) => ({ left: 300, right: 700, top, bottom });
		expect(resultTop([], 1000, 800, 200, 60)).toBe(370);
		expect(resultTop([box(300, 420), box(440, 480)], 1000, 800, 200, 60)).toBe(492);
		expect(resultTop([box(200, 780)], 1000, 800, 200, 60)).toBe(128);
		expect(resultTop([box(30, 640)], 1000, 720, 200, 60)).toBe(648);
		expect(resultTop([{ left: 0, right: 1000, top: 0, bottom: 800 }, box(300, 400)], 1000, 800, 200, 60)).toBe(412);
	});
});

describe('the watcher', () => {
	let clock = 1_800_000_000_000;
	/** @type {any} */ let gs;
	/** @type {any} */ let scene;
	/** @type {any} */ let settings;
	/** @type {() => void} */ let stop;
	const wait = (/** @type {number} */ ms) => vi.advanceTimersByTimeAsync(ms);
	beforeEach(async () => {
		// later than the test before: the game state's stamps only ever move forward
		vi.useFakeTimers({ now: (clock += 3_600_000) });
		gs = await import('../../src/lib/gameState.js');
		scene = await import('../../src/stores/sceneStore');
		settings = await import('../../src/lib/gameSettings.js');
		const { startRoundBest } = await import('../../src/lib/roundBestRuntime.js');
		settings.forceGameId('maze-' + Math.random().toString(36).slice(2));
		gs.commitGameState({ state: 'menu', outcome: '', vars: {} });
		scene.isLocked.set(true);
		stop = startRoundBest();
	});
	afterEach(() => {
		stop();
		scene.isLocked.set(null);
		settings.forceGameId(null);
		vi.useRealTimers();
	});
	const round = async (/** @type {number} */ ms, /** @type {string} */ outcome) => {
		gs.setGameState('playing');
		await wait(ms);
		gs.setGameState('over', { outcome });
		await wait(300);
		return get(roundResult);
	};

	it('a game on plain game states: first best, slower, faster, lost', async () => {
		expect(await round(20000, 'won')).toMatchObject({ time: 20, bestTime: 20, newTime: true });
		expect(await round(25000, 'won')).toMatchObject({ time: 25, bestTime: 20, newTime: false });
		expect(await round(12000, 'won')).toMatchObject({ time: 12, bestTime: 12, newTime: true });
		expect(await round(2000, 'lost')).toBe(null);
		expect(await round(15000, 'won')).toMatchObject({ bestTime: 12 });
	});
	it('a pause does not count, also one still open at the end', async () => {
		gs.setGameState('playing');
		await wait(5000);
		gs.setGameState('paused');
		await wait(9000);
		gs.setGameState('playing');
		await wait(1000);
		gs.setGameState('paused');
		await wait(4000);
		gs.setGameState('over', { outcome: 'won' });
		await wait(300);
		expect(get(roundResult)?.time).toBe(6);
	});
	it('a game variable called score is a score; the card goes when the next round starts', async () => {
		gs.setGameState('playing');
		gs.setGameVar('Score', 40);
		await wait(1000);
		gs.setGameState('over', { outcome: 'lost' });
		await wait(300);
		expect(get(roundResult)).toMatchObject({ time: null, score: 40, newScore: true });
		gs.setGameState('playing');
		expect(get(roundResult)).toBe(null);
	});
	it('another game starts with no best', async () => {
		await round(10000, 'won');
		settings.forceGameId('other-' + Math.random().toString(36).slice(2));
		expect(await round(30000, 'won')).toMatchObject({ bestTime: 30, newTime: true });
	});
	it('nobody playing here: nothing is filed', async () => {
		scene.isLocked.set(null);
		expect(await round(10000, 'won')).toBe(null);
	});
	it('a late joiner who only sees the end files nothing', async () => {
		gs.commitGameState({ state: 'over', outcome: 'won', round: 7, startedAt: Date.now() - 5000 });
		await wait(300);
		expect(get(roundResult)).toBe(null);
	});
	it('a kit round: its own clock without the intro, and no time when the clock ran out', async () => {
		const { kit, tickKit } = await import('../../src/lib/kit/runtime.js');
		const R = /** @type {any} */ (kit).impls.round;
		const run = async (/** @type {number} */ ms) => {
			for (let t = 0; t < ms; t += 100) {
				await wait(100);
				tickKit();
			}
		};
		R.configure(3, 0, 'lose', 1);
		R.start();
		await run(3000);
		const at = R.elapsed();
		await run(8000);
		R.win('out');
		const seconds = R.elapsed();
		await run(300);
		expect(seconds - at).toBeCloseTo(8, 1);
		expect(get(roundResult)?.time).toBeCloseTo(seconds, 1);
		expect(get(roundResult)?.newTime).toBe(true);
		R.configure(0, 2, 'win', 1);
		R.restart();
		await run(2600);
		expect(get(gs.gameState).state).toBe('over');
		expect(get(roundResult)).toBe(null);
	});
});
