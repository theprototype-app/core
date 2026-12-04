// mac-play-sim-successor-3: one battery entry of play-sim-successor (split by case, each under 5 min on the Deck):
// the host is asked share-or-stash in Play (needs #717's Play notices). The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-askinplay.test.cjs
process.env.SS_CASES = 'askinplay';
require('./lib/playSimSuccessor.cjs');
