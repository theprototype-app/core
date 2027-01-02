import { describe, it, expect } from 'vitest';
import { clipboardFiles } from '../../src/lib/clipboardPaste.js';

describe('clipboardPaste helpers', () => {
	it('takes files directly, else file items', () => {
		const f = /** @type {any} */ ({ name: 'a.png' });
		expect(clipboardFiles({ files: [f], items: [] })).toEqual([f]);
		expect(clipboardFiles({ files: [], items: [{ kind: 'file', getAsFile: () => f }, { kind: 'string' }] })).toEqual([f]);
		expect(clipboardFiles(null)).toEqual([]);
	});
});
