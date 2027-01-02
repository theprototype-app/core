// a hosting page back from a reload without the scene, beside a view-only peer whose copy the role gate drops: warned once
import { describe, it, expect, beforeEach } from 'vitest';
import { viewerHeldWorld, clearViewerWorldWarnings, VIEWER_WORLD_WARN_MS, VIEWER_WORLD_TEXT } from '../../src/lib/viewerHeldWorld';

const f = (/** @type {any} */ o = {}) => ({ peerId: 'V', hosting: true, held: 0, makes: 1, now: 1000, ...o });

describe('viewerHeldWorld', () => {
	beforeEach(() => clearViewerWorldWarnings());

	it('warns an empty hosting page once per peer for a while', () => {
		expect(viewerHeldWorld(f())).toBe(true);
		expect(viewerHeldWorld(f({ now: 2000 }))).toBe(false);
		expect(viewerHeldWorld(f({ peerId: 'W', now: 2000 }))).toBe(true);
		expect(viewerHeldWorld(f({ now: 1000 + VIEWER_WORLD_WARN_MS }))).toBe(true);
		expect(VIEWER_WORLD_TEXT).not.toMatch(/\u2014/);
	});

	it('says nothing when the page holds objects, is not the host, or the message makes nothing', () => {
		expect(viewerHeldWorld(f({ held: 3 }))).toBe(false);
		expect(viewerHeldWorld(f({ hosting: false }))).toBe(false);
		expect(viewerHeldWorld(f({ makes: 0 }))).toBe(false);
		expect(viewerHeldWorld(f({ peerId: '' }))).toBe(false);
	});

	it('stays bounded', () => {
		for (let i = 0; i < 100; i++) viewerHeldWorld(f({ peerId: 'p' + i }));
		expect(viewerHeldWorld(f({ peerId: 'p99', now: 1001 }))).toBe(false);
		expect(viewerHeldWorld(f({ peerId: 'p0', now: 1001 }))).toBe(true); // the oldest left the table
	});
});
