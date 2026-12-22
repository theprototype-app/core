import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The edit side of the maps (undo, pictures, linked slots) is the editor's. Play booted all of it for the four lines
// that take a peer's edit; one import back from the receive path brings it to every phone again.
const read = (/** @type {string} */ f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');

test('a page that only receives map edits does not boot the edit side', () => {
	for (const file of ['commandsHandler.svelte.js', 'materialMapReceive.js', 'materialsHandler.js', 'materialMapTextures.js'])
		expect(read(file), file).not.toMatch(/^import[^;]*from\s*['"][^'"]*\/materialMaps(\.js)?['"]/m);
});
