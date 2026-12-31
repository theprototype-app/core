import { describe, it, expect } from 'vitest';
import { quietTracker, QUIET_MS } from '../../src/lib/render/quietMoment.js';

describe('a quiet moment for the automatic picture', () => {
	it('is quiet only after the hands were still for the whole time', () => {
		const t = quietTracker(1000);
		expect(t.quiet(1000 + QUIET_MS - 1)).toBe(false);
		expect(t.quiet(1000 + QUIET_MS)).toBe(true);
		t.moved(2000);
		expect(t.quiet(2100)).toBe(false);
		expect(t.due(2100)).toBe(QUIET_MS - 100);
		expect(t.quiet(2000 + QUIET_MS)).toBe(true);
		expect(t.due(2000 + QUIET_MS)).toBe(0);
	});

	it('is never quiet while a pointer is held, however long', () => {
		const t = quietTracker(0);
		t.down(1, 100);
		expect(t.quiet(100 + 60_000)).toBe(false);
		expect(t.due(100 + 60_000)).toBe(QUIET_MS);
		t.up(1, 70_000);
		expect(t.quiet(70_000 + QUIET_MS - 1)).toBe(false);
		expect(t.quiet(70_000 + QUIET_MS)).toBe(true);
	});

	it('two fingers: quiet only after both are up', () => {
		const t = quietTracker(0);
		t.down(1, 10);
		t.down(2, 20);
		t.up(1, 500);
		expect(t.quiet(5000)).toBe(false);
		t.up(2, 5000);
		expect(t.quiet(5000 + QUIET_MS)).toBe(true);
	});

	it('a pointer that left without an up does not hold it for ever', () => {
		const t = quietTracker(0);
		t.down(7, 10);
		t.reset();
		expect(t.quiet(10 + QUIET_MS)).toBe(true);
	});

	it('an older time never moves the clock back', () => {
		const t = quietTracker(0);
		t.moved(1000);
		t.moved(200);
		expect(t.quiet(200 + QUIET_MS)).toBe(false);
		expect(t.quiet(1000 + QUIET_MS)).toBe(true);
	});
});
