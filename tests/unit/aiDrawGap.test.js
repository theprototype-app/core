// @ts-nocheck
// gaps-look-perf: while an AI tool call runs on a device that draws slowly, the view leaves time between frames
import { describe, it, expect } from 'vitest';
import { beginAiEdit, endAiEdit, aiDrawGapMs, AI_SLOW_FRAME_MS, AI_DRAW_GAP_MAX_MS, AI_DRAW_GAP_CALL_MS } from '../../src/lib/sceneEditBy.js';

describe('aiDrawGapMs', () => {
	it('is 0 with no call running, however slow the frame', () => {
		expect(aiDrawGapMs(300)).toBe(0);
		expect(aiDrawGapMs(5000)).toBe(0);
	});
	it('is 0 on a device that draws fast, call or not', () => {
		beginAiEdit('Claude');
		expect(aiDrawGapMs(8)).toBe(0);
		expect(aiDrawGapMs(33)).toBe(0);
		expect(aiDrawGapMs(AI_SLOW_FRAME_MS)).toBe(0);
		expect(aiDrawGapMs(NaN)).toBe(0);
		endAiEdit();
	});
	it('leaves twice the frame time to a running call on a slow device, up to the cap', () => {
		beginAiEdit('Claude');
		expect(aiDrawGapMs(150)).toBe(450);
		expect(aiDrawGapMs(300)).toBe(900);
		expect(aiDrawGapMs(9000)).toBe(AI_DRAW_GAP_MAX_MS);
		endAiEdit();
		expect(aiDrawGapMs(300)).toBe(0);
	});
	it('nested calls hold it until the last one ends', () => {
		beginAiEdit('Claude');
		beginAiEdit('Claude');
		endAiEdit();
		expect(aiDrawGapMs(300)).toBe(900);
		endAiEdit();
		expect(aiDrawGapMs(300)).toBe(0);
	});
	it('a call that still runs after a few seconds waits on something else: every frame draws again', () => {
		beginAiEdit('Claude');
		const t = performance.now();
		expect(aiDrawGapMs(300, t + AI_DRAW_GAP_CALL_MS - 100)).toBe(900);
		expect(aiDrawGapMs(300, t + AI_DRAW_GAP_CALL_MS + 100)).toBe(0);
		endAiEdit();
	});
});
