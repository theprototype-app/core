// @ts-nocheck
// The Editor role's one sentence, the same words wherever the role is given: the role list in the Connected panel,
// both Editor access buttons on a connection request, and the invite sheet when Edit is picked.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const SENTENCE = 'Editors can use any file the scene can reference.';
const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

describe('Editor role text', () => {
	it.each([
		['src/components/menu/Users.svelte', /role-menu-item[^\n]*title=\{r === 'editor' \? '([^']+)' : undefined\}/],
		['src/components/menu/connect/ConnectInfoDrawer.svelte', /title="Approve with edit access\. ([^"]+)">Editor access</],
		['src/components/menu/Toasts.svelte', /'Approve and grant edit access\. ([^']+)'\}>Editor access</],
		['src/components/menu/InviteSheet.svelte', /\{#if role === 'edit'\}<p class="inv-note" id="invite-editor-note">([^<]+)<\/p>\{\/if\}/]
	])('%s says the sentence, word for word', (file, re) => {
		expect(read(file).match(re)?.[1]).toBe(SENTENCE);
	});
	it('nowhere else, and only once per place', () => {
		for (const f of ['src/components/menu/Users.svelte', 'src/components/menu/connect/ConnectInfoDrawer.svelte', 'src/components/menu/Toasts.svelte', 'src/components/menu/InviteSheet.svelte'])
			expect(read(f).split(SENTENCE).length - 1).toBe(1);
	});
});
