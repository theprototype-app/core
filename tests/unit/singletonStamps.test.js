// @ts-nocheck: a recording peer stood in ad hoc
// Two writes of a scene singleton inside one millisecond: peers take only a strictly newer stamp (music, environment),
// so the second write must carry a higher stamp than the first or it is dropped on every peer.
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('$lib/audioEngine', () => ({ ensureAudioContext: () => null, bus: () => null, resumeAudio: () => {}, resumable: () => false }));
vi.mock('../../src/lib/audioEngine', () => ({ ensureAudioContext: () => null, bus: () => null, resumeAudio: () => {}, resumable: () => false }));

const { peers } = await import('../../src/stores/appStore');
const sm = await import('../../src/lib/sceneMusic.js');

afterEach(() => vi.restoreAllMocks());

describe('singleton stamps inside one millisecond', () => {
	it('music: a second write in the same ms is stamped newer, so a strict receiver takes it', () => {
		const sent = [];
		peers.set({ send: (m) => sent.push(m) });
		vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
		sm.setMusicVolume(0.3);
		sm.setMusicVolume(0.6);
		const music = sent.filter((m) => m.type === 'music');
		expect(music.length).toBe(2);
		expect(music[1].changedAt).toBeGreaterThan(music[0].changedAt);
		// receivers take only incoming > current (singletonSync newer, equalWins off for music)
		peers.set(null);
	});
});
