// The room's "Files added to a scene:" setting: the host sets it, guests follow the host only, the wire
// shape, and what an ask for a scene file reads under each value.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { sceneFilesScope, setSceneFilesScope, applySceneFilesScope, sceneFilesScopeMessage, sceneFilesRoomOnly, startSceneFilesScope, resetSceneFilesScopeForTest } from '../../src/lib/sceneFilesScope.js';
import { sessionHost } from '../../src/lib/connectionState.js';
import { rolesInfo } from '../../src/lib/cloudHooks.js';
import { VALIDATORS } from '../../src/lib/wireValidate.js';
import { fileSharedFor, assetAnswerable } from '../../src/lib/sessionVolumeCore.js';

/** @type {any[]} */
const sent = [];
startSceneFilesScope((d) => sent.push(d));

describe('Files added to a scene:', () => {
	beforeEach(() => {
		sessionHost.set(null);
		rolesInfo.set(null);
		resetSceneFilesScopeForTest();
		sent.length = 0;
	});
	it('defaults to Whole session and says nothing on the wire until changed', () => {
		expect(get(sceneFilesScope).scope).toBe('session');
		expect(sceneFilesRoomOnly()).toBe(false);
		expect(sceneFilesScopeMessage()).toBe(null);
	});
	it('the host sets it and tells the room; a guest may not', () => {
		expect(setSceneFilesScope('scene')).toBe(true);
		expect(sceneFilesRoomOnly()).toBe(true);
		expect(sent.at(-1)).toMatchObject({ type: 'scenefiles', scope: 'scene' });
		expect(sceneFilesScopeMessage()?.scope).toBe('scene');
		sessionHost.set('host-1');
		// a new room: back to the default until the host's handshake says otherwise
		expect(sceneFilesRoomOnly()).toBe(false);
		expect(setSceneFilesScope('scene')).toBe(false);
		expect(sceneFilesRoomOnly()).toBe(false);
	});
	it('follows the host (or an admin) only, latest stamp wins', () => {
		sessionHost.set('host-1');
		applySceneFilesScope({ scope: 'scene', at: 10 }, 'someone');
		expect(sceneFilesRoomOnly()).toBe(false);
		applySceneFilesScope({ scope: 'scene', at: 10 }, 'host-1');
		expect(sceneFilesRoomOnly()).toBe(true);
		applySceneFilesScope({ scope: 'session', at: 5 }, 'host-1');
		expect(sceneFilesRoomOnly()).toBe(true);
		rolesInfo.set(/** @type {any} */ ({ amAdmin: false, myRole: 'editor', roleOf: (/** @type {string} */ id) => (id === 'adm' ? 'admin' : 'editor') }));
		applySceneFilesScope({ scope: 'session', at: 20 }, 'adm');
		expect(sceneFilesRoomOnly()).toBe(false);
		applySceneFilesScope({ scope: 'nobody', at: 30 }, 'host-1');
		expect(get(sceneFilesScope).scope).toBe('session');
	});
	it('the wire shape takes the two values and a finite stamp only', () => {
		expect(VALIDATORS.scenefiles({ type: 'scenefiles', scope: 'scene', at: 1 })).toBe(true);
		expect(VALIDATORS.scenefiles({ type: 'scenefiles', scope: 'session', at: 1 })).toBe(true);
		expect(VALIDATORS.scenefiles({ type: 'scenefiles', scope: 'all', at: 1 })).toBe(false);
		expect(VALIDATORS.scenefiles({ type: 'scenefiles', scope: 'scene', at: 'x' })).toBe(false);
	});
});

describe('an ask by hash for a file a scene pushed', () => {
	const pushed = { id: 'r1', hash: 'h1', share: 'mine', sceneShare: true };
	const byHand = { id: 'r2', hash: 'h2', share: 'mine' };
	const rows = [{ id: 'r1', hash: 'h1' }, { id: 'r2', hash: 'h2' }];
	it('Whole session: answered wherever the asker stands', () => {
		expect(fileSharedFor([pushed, byHand], rows, 'h1', false)).toBe(true);
	});
	it('Only people in that scene: refused to a peer elsewhere, answered in the scene', () => {
		expect(fileSharedFor([pushed, byHand], rows, 'h1', true)).toBe(false);
		expect(fileSharedFor([pushed, byHand], rows.filter((r) => r.hash === 'h1'), 'h1', true)).toBe(false);
		expect(fileSharedFor([pushed], [], 'h1', false)).toBe(true);
	});
	it('a file shared by hand stays session-wide, also when somebody else lists it', () => {
		expect(fileSharedFor([pushed, byHand], rows, 'h2', true)).toBe(true);
		expect(fileSharedFor([], [{ id: 'other', hash: 'h1' }], 'h1', true)).toBe(true);
	});
	it('the open scene does not vouch for a file to a peer elsewhere (inScene is false there)', () => {
		expect(assetAnswerable({ shared: false, inScope: false, sceneOpen: true, inScene: false })).toBe(false);
	});
});
