// @ts-nocheck
// The Editor role's one sentence, the same words wherever the role is given: the role list in the Connected panel,
// both Editor access buttons on a connection request, and the invite sheet when Edit is picked. Every place reads
// it from one store (sceneRefTrust.editorFilesNote), so it follows "My files in a scene:" everywhere at once.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { editorFilesText, normalizeSceneRefs } from '../../src/lib/sceneRefTrust.js';

const SENTENCE = 'Editors can use any file the scene can reference.';
const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const FILES = ['src/components/menu/Users.svelte', 'src/components/menu/connect/ConnectInfoDrawer.svelte', 'src/components/menu/Toasts.svelte', 'src/components/menu/InviteSheet.svelte'];

describe('Editor role text', () => {
	it('the default sentence is unchanged, and the strict one says what an Editor can still use', () => {
		expect(editorFilesText('any')).toBe(SENTENCE);
		expect(editorFilesText('mine')).toBe('Editors can use the files you added or shared. You are asked about any other.');
		expect(editorFilesText('mine')).not.toMatch(/\u2014/);
	});
	it('an unknown saved value is the default, never the strict one by accident or the reverse', () => {
		for (const v of [undefined, null, '', 'ANY', 'all', 1, {}]) expect(normalizeSceneRefs(v)).toBe('any');
		expect(normalizeSceneRefs('mine')).toBe('mine');
	});
	it.each([
		['src/components/menu/Users.svelte', /role-menu-item[^\n]*title=\{r === 'editor' \? \$editorFilesNote : undefined\}/],
		['src/components/menu/connect/ConnectInfoDrawer.svelte', /title=\{'Approve with edit access\. ' \+ \$editorFilesNote\}>Editor access</],
		['src/components/menu/Toasts.svelte', /'Approve and grant edit access\. ' \+ \$editorFilesNote\}>Editor access</],
		['src/components/menu/InviteSheet.svelte', /\{#if role === 'edit'\}<p class="inv-note" id="invite-editor-note">\{\$editorFilesNote\}<\/p>\{\/if\}/]
	])('%s reads the shared sentence', (file, re) => {
		expect(read(file)).toMatch(re);
	});
	it('no place keeps its own copy of the words', () => {
		for (const f of FILES) {
			expect(read(f)).not.toContain(SENTENCE);
			expect(read(f).split('$editorFilesNote').length - 1).toBe(1);
		}
	});
});
