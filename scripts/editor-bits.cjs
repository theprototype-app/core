// boot-diet (files: group, never add): TINY EDITOR-ONLY MODULES THAT SHARE ONE LAZY FILE. Each was a build file of its own
// (0.3-3 KB) because two or three lazy surfaces reach it. An export copies every file and the full build may hold 900.
//
// A file here is fetched whole, and every module in it runs, with the first member anything asks for. So a member must
// not notice that. The rules, for whoever adds one:
//   1. plain JS in src/lib whose top level only declares: no call but the few in tests/unit/editorBits.test.js;
//   2. every static import of it is boot code (it brings no lazy code along);
//   3. no page boots it, and no player's /play reaches it (check:lazy-groups holds the boot half, e2e play-entry the other).
// Static importers are fine for the same reason, so scripts/check-lazy-groups.cjs lets any file import this group.

const EDITOR_BITS = [
	'avatars/osaRegistry', 'clipboardPaste', 'codePopout', 'dialogue/hint', 'explorerPickerCore', 'film/filmThumb', 'flowLint',
	'gizmo/toolPress', 'infoPicture', 'judgeForCore', 'perf/profilerView', 'download/rigSample', 'render/index',
	'rig/constraintKeys', 'sceneLicences', 'sdk/lifecycleEnv', 'sim/debug', 'slotFlash', 'testPlayers/lazy', 'timelineOpen'
];
/** the group's `test` in vite.config.ts */
const EDITOR_BITS_TEST = new RegExp(`[\\\\/]src[\\\\/]lib[\\\\/](?:${EDITOR_BITS.map((f) => f.replace('/', '[\\\\/]')).join('|')})\\.js$`);

module.exports = { EDITOR_BITS, EDITOR_BITS_TEST };
