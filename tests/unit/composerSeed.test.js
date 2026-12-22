import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { composerSeed, seedAssistant, pickedRequest } from '../../src/lib/chat/composerSeed.js';
import { chatHidden, chatTab } from '../../src/stores/appStore';

describe('Change with AI', () => {
	it('starts a request that names the object and the kind of pick', () => {
		expect(pickedRequest('faces', 'Vase')).toBe('Change only the faces I picked on "Vase": ');
		expect(pickedRequest('edges', '')).toBe('Change only the edges I picked: ');
		expect(pickedRequest('vertices', '  a\n b ')).toBe('Change only the vertices I picked on "a b": ');
	});

	it('opens the Assistant tab with the words waiting', () => {
		seedAssistant('hello ');
		expect(get(composerSeed)).toBe('hello ');
		expect(get(chatTab)).toBe('assistant');
		expect(get(chatHidden)).toBe('');
	});
});
