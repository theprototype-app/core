// DOCS-24 (2.0): the app ships only the newest part of CHANGELOG.md in its lazy What's new chunk; the repo file stays
// whole and the full history is one link away. Pure text in, text out, so the vite plugin and a unit test share it.

export const FULL_HISTORY_URL = 'https://github.com/theprototype-app/core/blob/main/CHANGELOG.md';

/**
 * Keep the intro and every release from `minMajor` up; when none qualifies (a build before the first 2.x entry),
 * keep the newest `fallbackKeep` releases. A closing line links the full history.
 * @param {string} source the whole CHANGELOG.md
 * @param {{minMajor?: number, fallbackKeep?: number}} [opts]
 */
export function trimChangelog(source, { minMajor = 2, fallbackKeep = 3 } = {}) {
	const parts = String(source).split(/^(?=## )/m);
	const intro = parts[0];
	const releases = parts.slice(1);
	const major = (/** @type {string} */ r) => Number(/^## v?(\d+)\./.exec(r)?.[1] ?? NaN);
	let kept = releases.filter((r) => major(r) >= minMajor);
	if (!kept.length) kept = releases.slice(0, fallbackKeep);
	const dropped = releases.length - kept.length;
	const tail = dropped > 0 ? `\n## Older releases\n\nThe full history of every release is in the [complete changelog](${FULL_HISTORY_URL}).\n` : '';
	return intro + kept.join('').replace(/\s*$/, '\n') + tail;
}
