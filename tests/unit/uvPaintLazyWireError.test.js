import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';

// claude:9 on #822 (boot-diet-191): a remote's UV-paint stroke loads uvEditor on its first message; if that load
// fails, the stroke is counted as a wire error (never a silent catch), so a peer whose strokes never land is visible.
vi.mock('../../src/stores/appStore', () => ({ showToast: () => {} }));
vi.mock('../../src/lib/diagnostics', () => ({ log: () => {}, registerDiagnosticsSection: () => {} }));
const { noteWireError, wireErrorCount, clearWireErrors } = await import('../../src/lib/wireErrors.js');

const src = readFileSync(new URL('../../src/lib/peerHandler.svelte.js', import.meta.url), 'utf8');

describe('a failed uvEditor load on a remote stroke is a wire error', () => {
	it('the uvpaint branch catches into noteWireError, not an empty catch', () => {
		const line = src.split('\n').find((l) => l.includes("import('$lib/uvEditor')"));
		expect(line).toBeTruthy();
		expect(line).toMatch(/\.catch\(\(e\) => noteWireError\(conn\.peer, 'lazy:' \+ kind, e\)\)/);
		expect(line).not.toMatch(/\.catch\(\(\) => \{\}\)/);
	});
	it('each failed stroke message counts once', () => {
		clearWireErrors();
		const before = get(wireErrorCount);
		noteWireError('peer-a', 'lazy:uvpaint', new Error('Failed to fetch dynamically imported module'), { quiet: true });
		noteWireError('peer-a', 'lazy:uvpaintend', new Error('Failed to fetch dynamically imported module'), { quiet: true });
		expect(get(wireErrorCount) - before).toBe(2);
	});
});
