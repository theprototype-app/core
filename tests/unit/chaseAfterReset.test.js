// @ts-nocheck — plain fixtures; the code under test is typed
// A player who is put back to a gate never looks at the wall that hunts them: it stands behind them in the same step,
// also while the answer of the wall's keeper is still on its way, and what carries its picture is moved at once.
import { describe, expect, it, vi } from 'vitest';
import { createChaseHost } from '../../src/lib/chase/chaseHost.js';

vi.mock('../../src/lib/chase/chasePlay.js', () => ({ tickChase: () => void globalThis.__chaseTicks.push('tick'), chaseDebug: () => null }));

const LINE = [[0, 0, 0], [0, 0, 2000]];
/** one player 300 m along, the front at `front`; the keeper is this device or another one that has not answered yet */
function game(front, keeper) {
	const g = { now: 100000, at: [0, 0, 300], felt: null, asked: [], restarts: 0, run: null };
	const config = { points: LINE, back: 120 };
	const host = createChaseHost(
		{
			config: () => config,
			state: () => ({ off: false, run: g.run }),
			run: (r) => keeper && (g.run = r),
			back: (r, caught) => {
				g.asked.push(caught);
				if (keeper) g.run = r;
			},
			feel: (f) => (g.felt = f)
		},
		{ now: () => g.now, isAuthority: () => keeper, me: () => g.at, others: () => [], held: () => false, points: (c) => c.points, calm: () => false,
			restart: () => ((g.restarts++, (g.at = [0, 0, 10])), true) }
	);
	g.step = (ms = 16) => ((g.now += ms), host.tick());
	g.run = { at: g.now, s: front, v: 0 };
	for (let i = 0; i < 50; i++) g.step();
	return g;
}

describe('the wall after a reset', () => {
	for (const keeper of [true, false]) {
		const who = keeper ? 'the keeper' : 'a player whose keeper has not answered yet';
		it(`${who}: a crash puts it behind the gate in the same step`, () => {
			const g = game(200, keeper);
			g.at = [0, 0, 10];
			g.run = { ...g.run, s: 200, at: g.now };
			g.step(0);
			expect(g.felt.front[2]).toBeLessThan(10 - 60);
			for (let i = 0; i < 30; i++) {
				g.step();
				expect(g.felt.front[2]).toBeLessThan(10);
			}
			expect([g.asked, g.restarts]).toEqual([[false], 0]); // a crash: put back once, and nobody was caught
		});
		it(`${who}: a catch too`, () => {
			const g = game(290, keeper);
			g.run = { at: g.now, s: 305, v: 0 };
			g.step(0);
			expect(g.felt.front[2]).toBeLessThan(10 - 60);
			expect([g.asked, g.restarts]).toEqual([[true], 1]);
		});
	}
	it('an answer that never comes: the shared front counts again', () => {
		const g = game(200, false);
		g.at = [0, 0, 10];
		g.step(0);
		g.at = [0, 0, 400];
		g.now += 3000;
		g.step();
		expect(g.felt.front[2]).toBeCloseTo(200, -1);
	});
});

it('a reset steps the wall and then what follows it, once, also when the wall itself asked for it', async () => {
	const seen = (globalThis.__chaseTicks = []);
	const { chaseAfterPut, kit, onChaseMoved, tickKit } = await import('../../src/lib/kit/runtime.js');
	onChaseMoved(() => void seen.push('follow'));
	chaseAfterPut();
	expect(seen).toEqual([]); // no wall in the scene
	kit.impls.chase.extra.configure({ points: LINE });
	tickKit();
	await vi.waitFor(() => (tickKit(), expect(seen).toContain('tick')));
	seen.length = 0;
	chaseAfterPut();
	expect(seen).toEqual(['tick', 'follow']);
	kit.impls.chase.extra.configure(null);
});
