// 38 R1 — the settings lock, part B (Accessibility + the first half of Shortcuts). The suite is
// lock-settings.test.cjs; this file only selects part B so each part stays well under the
// runner's 8-minute cap (the parts are listed there).
process.env.LOCK_SETTINGS_PART = 'b';
require('./lock-settings.test.cjs');
