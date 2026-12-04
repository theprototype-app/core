// THE BROWSER FLOOR — the oldest browsers the BUILT app runs in, in one place.
//
// Measured on the v1.88.1 build (lane mac-browser-floor, Dec 2026), not taken from a table:
//   - syntax: every shipped .js file parses as ES2022 and not every one as ES2021. ES2022 is
//     what three.js itself needs (class static blocks, `static{ e.prototype.isVector3 = !0 }`,
//     in the chunk both boots load) and class fields / private methods (xyflow, svelte).
//     Class static blocks arrived in Chrome 94, Firefox 93 and Safari 16.4.
//   - regex lookbehind `(?<!...)` ships in the boot of both pages (scriptLint, scriptDerive,
//     ConnectClaude): Safari 16.4 is the first Safari that can even PARSE such a file.
//   - WebGL 2: three r163+ has no WebGL 1 renderer; a browser without it gets NoWebGLScreen.
//   - the bundler's own target: vite 8's default `baseline-widely-available` is exactly the
//     list below, and vite.config.ts now pins it from here, so a vite upgrade that moves its
//     default cannot raise the floor silently.
// Readers: vite.config.ts (build.target), scripts/check-browser-floor.cjs (postbuild: fails the
// build when shipped syntax is newer than SYNTAX_ECMA, and keeps the message below in sync),
// static/boot-prefs.js (the unsupported-browser message, its generated FLOOR block) and README.md.
// Raising the floor is a decision: change it here, run `node scripts/check-browser-floor.cjs --write`,
// and update README's "Browser support".

/** Minimum versions, as vite/esbuild target names. */
export const BROWSER_FLOOR = {
	chrome: '111',
	edge: '111',
	firefox: '114',
	safari: '16.4',
	ios: '16.4'
};

/** `build.target` for vite. */
export const BUILD_TARGET = Object.entries(BROWSER_FLOOR).map(([name, v]) => name + v);

/** The newest ECMAScript syntax year every floor browser parses (Firefox 114 and Safari 16.4 stop at ES2022: no regex `v` flag). */
export const SYNTAX_ECMA = 2022;

/** One line for people: what the unsupported-browser message and README say. */
export const FLOOR_TEXT = 'Chrome or Edge 111, Firefox 114, Safari 16.4 (iPhone and iPad: iOS 16.4) or newer, with WebGL 2';
