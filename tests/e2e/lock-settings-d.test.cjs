// 38 R1 — the settings lock, part D (Save options … About, any section added later, and the
// 390x844 pass). The suite is lock-settings.test.cjs; this file only selects part D so each part
// stays well under the runner's 8-minute cap (the parts are listed there).
process.env.LOCK_SETTINGS_PART = 'd';
require('./lock-settings.test.cjs');
