# play-replay

Records a short scripted Play session of a game, replays its inputs on another build or another
scene file, and compares what happened. It is the check behind the 2.0 convert step: a scene whose
graph nodes were converted must play the same session to the same result.

## Parts

| file | what |
|---|---|
| `driver.cjs` | `record(browser, session, { scene })` and `replay(browser, recording, { scene })` |
| `compare.cjs` | `compareTraces(a, b, tolerance)`: pure, no browser |
| `sessions/<slug>.cjs` | one scripted session per game |
| `cli.cjs` | `record`, `replay`, `compare` from a shell |
| `tests/e2e/play-replay.test.cjs` | the proof: per game, two replays equal the recording and a deliberate change is caught |
| `tests/e2e/games-convert.test.cjs` | the eleven kept games through the convert step: opened, saved twice, replayed, and against the old graph nodes where the step changed any |
| `tests/unit/playReplayCompare.test.js` | the comparer's rules |

## What a recording holds

- `inputs`: every action with its session time in ms (`play`, `hud` button by text, `call` of a module
  hook, `eval`, `key`, `mouse`). A replay needs only these, not the script.
- `meta`: the seed, the clock constants, the scene file's hash.
- `samples`: every 250 ms of game time: game state, round, outcome, visible HUD screen, game vars, the
  transform and visibility of every top-level object, the session's own `probe`.
- `events`: the trigger log, game state and game var changes, each with its session time.
- `end`: a last sample that also holds named children (two levels) and every trigger count.

Objects are keyed by name plus their order among objects of that name, because spawned copies get
random ids.

## Why two runs are equal

1. The page runs on Playwright's fake clock, installed with a fixed time before the first document.
   Boot and scene load run with time flowing; then the clock is paused at a fixed instant and moves
   only in 50 ms steps. `Date.now()` and `performance.now()` are the same numbers in every run, so the
   fixed-step physics does the same steps.
2. `Math.random` is seeded.
3. After every input the driver waits in real time with the clock paused (300 ms after `play` and a
   HUD press, 100 ms after a hook call). The app's chunked work is not on the fake clock; without
   this wait the simulation started 20 steps later in one run of two.

Do not use `h.eventually`, `locator.click()` or `waitForTimeout` for game time in a session: they
run on real time.

## Writing a session

```js
module.exports = {
	slug: 'my-game',
	seed: 7,
	hook: '__myGame', // window.__myGame, for api.call
	probe: '() => window.__myGame.ball()', // optional, sampled with every sample
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('Start');
		await api.call('kick', [0, 1, 0], 5);
		await api.wait(3000);
	}
};
```

A game whose module is not built in lists the module ids in `modules: ['music-lab', 'music-fx']`: their
packed zips (`MODULES_REPO`) are installed before the scene loads, and a replay installs them too.

`ready: '() => ...'` is a page test the driver waits for in real time before time 0 (a world that is
generated after the load), and `api.play({ sim: false })` is Play in a scene that starts no physics.

`api.read(fn)` reads from the page without logging. A script may decide on it while recording (see
`sessions/marble-maze.cjs`); the replay then re-issues the logged actions and never reads.

## Options of `record` and `replay`

- `mutate: { fn, arg, settleMs }` runs once after the scene loaded and before time 0; what it returns is
  kept in `meta.mutated`. The convert step's check uses it to put a file's old graph nodes back
  (`restoreGraphs`, past the door) and to change one value of one converted node.
- `shot: <path>` writes the last frame as a PNG, taken on the paused clock.

## Tolerances

The defaults (1e-9) are for a build replaying itself. For a converted scene use `--loose` (1 mm,
1e-4 rotation, 1e-3 on numbers, 50 ms on an event's time), and pass `ignore` for anything a
conversion changes on purpose. State names, screens, trigger counts and the order of events per
stream are always exact.

A session can carry `ignore` (name patterns) for motion that counts rendered frames instead of
time: such motion is not repeatable on any clock. Marble Maze's coins are the one case so far
(0.05 rad per frame); say why in the session file, and keep the state behind it (a variable) compared.

## Run

```sh
PLAY_REPLAY_SCENES=<scenes checkout> node tests/e2e/play-replay.test.cjs
node scripts/play-replay/cli.cjs record target-toss --out rec.json
node scripts/play-replay/cli.cjs replay rec.json --scene converted.tpscene --out replay.json
node scripts/play-replay/cli.cjs compare rec.json replay.json --loose
```
