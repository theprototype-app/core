// 1.93 B7 (owner): the agents' camera frustums are an editor's helper — a viewer sees them only with the helpers on.
import { describe, it, expect } from 'vitest';
import { agentMarkerShown } from '../../src/lib/agentLog.js';

describe('agentMarkerShown (1.93 B7)', () => {
	it('editors and a build without roles see them while the switch is on', () => {
		expect(agentMarkerShown(true, 'editor', false)).toBe(true);
		expect(agentMarkerShown(true, null, false)).toBe(true);
		expect(agentMarkerShown(false, 'editor', true)).toBe(false);
	});
	it('a viewer sees them only with the helpers shown', () => {
		expect(agentMarkerShown(true, 'viewer', false)).toBe(false);
		expect(agentMarkerShown(true, 'viewer', true)).toBe(true);
		expect(agentMarkerShown(false, 'viewer', true)).toBe(false);
	});
});
