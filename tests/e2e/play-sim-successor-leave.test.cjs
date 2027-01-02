// mac-play-sim-successor-3: one battery entry of play-sim-successor (split by case, each under 5 min on the Deck):
// the stepper closes its tab (its goodbye) and crashes (no goodbye at all). The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-leave.test.cjs
process.env.SS_CASES = 'close,crash,leavepaused,olderfrozen';
require('./lib/playSimSuccessor.cjs');
