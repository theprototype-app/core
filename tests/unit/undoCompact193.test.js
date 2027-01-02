// 1.93 B9 (owner): an AI's edit notice is a compact one-line card that names the editor; other Undo offers keep the full card.
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { offerUndo, withdrawUndo } from '../../src/lib/undoToast.js';
import { toastStore } from '../../src/stores/appStore.js';

/** @param {string} id */
const entry = (id) => get(toastStore).find((t) => t && t.id === 'undo:' + id);

describe('offerUndo compact (1.93 B9)', () => {
	it('carries compact onto the card', () => {
		offerUndo({ id: 'b9-ai', text: 'Bot B edited blender.md', undo: () => true, compact: true });
		expect(entry('b9-ai')?.compact).toBe(true);
		withdrawUndo('b9-ai');
	});
	it('a plain offer stays the full card', () => {
		offerUndo({ id: 'b9-plain', text: 'Deleted 3 objects', undo: () => true });
		expect(entry('b9-plain')?.compact).toBe(false);
		withdrawUndo('b9-plain');
	});
});
