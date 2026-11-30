// 38 R1 — the settings lock, part C (the second half of Shortcuts + Explorer … Node types). The
// suite is lock-settings.test.cjs; this file only selects part C so each part stays well under
// the runner's 8-minute cap (the parts are listed there).
process.env.LOCK_SETTINGS_PART = 'c';
require('./lock-settings.test.cjs');
