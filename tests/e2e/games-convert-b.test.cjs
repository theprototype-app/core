// 2.0 TEMP-17, part b of the kept games through the convert step. The suite is games-convert.test.cjs;
// this file only selects the part (the parts are listed there).
process.env.GAMES_CONVERT_PART = 'b';
require('./games-convert.test.cjs');
