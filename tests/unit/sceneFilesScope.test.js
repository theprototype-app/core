// The room's "Files added to a scene:" setting: the host sets it, guests follow the host only, the wire
// shape, and what an ask for a scene file reads under each value.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { sceneFilesScope, setSceneFilesScope, applySceneFilesScope, sceneFilesScopeMessage, sceneFilesRoomOnly, startSceneFilesScope, resetSceneFilesScopeForTest } from '../../src/lib/sceneFilesScope.js';
import { sessionHost } from '../../src/lib/connectionState.js';
import { rolesInfo } from '../../src/lib/cloudHooks.js';
import { VALIDATORS } from '../../src/lib/wireValidate.js';
import { fileSharedFor, recordShared, bytesFromPeer, assetAnswerable, sweepListing, bulkListings } from '../../src/lib/sessionVolumeCore.js';
import { readFileSync } from 'node:fs';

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
	it('Whole session: answered wherever the asker stands', () => {
		expect(fileSharedFor([pushed, byHand], 'h1', false)).toBe(true);
	});
	it('Only people in that scene: refused to a peer elsewhere, answered in the scene', () => {
		expect(fileSharedFor([pushed, byHand], 'h1', true)).toBe(false);
		expect(fileSharedFor([pushed], 'h1', false)).toBe(true);
	});
	it('a file shared by hand stays session-wide', () => {
		expect(fileSharedFor([pushed, byHand], 'h2', true)).toBe(true);
	});
	it("a received row's card made from our own unshared bytes does not share those bytes", () => {
		const card = { id: 'r3', hash: 'h3', share: 'peer', heldBytes: 'h3' };
		expect(fileSharedFor([card], 'h3', false)).toBe(false);
		// once the row's bytes change, the card holds what the row's writer SENT (landBytes stamps the sender)
		expect(fileSharedFor([{ ...card, hash: 'h4', sharedBy: { id: 'g1', name: 'G' } }], 'h4', false)).toBe(true);
		// new bytes copied in from a record of ours carry no sender: not shared
		expect(fileSharedFor([{ ...card, hash: 'h4' }], 'h4', false)).toBe(false);
		// shared by hand afterwards: the person's choice
		expect(fileSharedFor([{ ...card, share: 'mine' }], 'h3', false)).toBe(true);
	});
	it('the open scene does not vouch for a file to a peer elsewhere (inScene is false there)', () => {
		expect(assetAnswerable({ shared: false, inScope: false, sceneOpen: true, inScene: false })).toBe(false);
	});
});

describe('answerable files follow our own sharing, never a row on the index', () => {
	const own = { id: 'p1', hash: 'h9' };
	it('a file we hold and never shared is not shared, whatever rows name it', () => {
		expect(fileSharedFor([own], 'h9', false)).toBe(false);
		expect(fileSharedFor([], 'h9', false)).toBe(false);
	});
	it('our own file bound to somebody\'s row (share peer, bytes never sent to us) is not shared', () => {
		const bound = { ...own, share: 'peer', owner: { id: 'host-1', name: 'Host' } };
		expect(recordShared(bound)).toBe(false);
		expect(fileSharedFor([bound], 'h9', false)).toBe(false);
	});
	it('an unnamed stamp (a copy of bytes from before stamps) does not count as sent', () => {
		expect(bytesFromPeer({ sharedBy: { id: '', name: '' } })).toBe(false);
		expect(recordShared({ ...own, share: 'peer', sharedBy: { id: '', name: '' } })).toBe(false);
		expect(bytesFromPeer({ sharedBy: { id: 42 } })).toBe(false);
	});
	it('a file shared with us whose bytes its sharer sent is passed on', () => {
		const received = { ...own, share: 'peer', sharedBy: { id: 'guest-1', name: 'G' } };
		expect(recordShared(received)).toBe(true);
		expect(fileSharedFor([received], 'h9', false)).toBe(true);
	});
	it('a file we shared by hand is shared; one we unshared or vetoed is not', () => {
		expect(recordShared({ ...own, share: 'mine' })).toBe(true);
		expect(recordShared({ ...own, share: 'no', wasShared: true })).toBe(false);
		expect(recordShared({ ...own, share: 'no', sharedBy: { id: 'guest-1', name: 'G' } })).toBe(false);
	});
	it('the answer path and the project listing read the same record rule, not the index rows', () => {
		const src = readFileSync(new URL('../../src/lib/sessionVolumes.js', import.meta.url), 'utf8');
		expect(src).toMatch(/shared: fileSharedFor\(get\(explorerItems\), hash, elsewhere\)/);
		expect(src).toMatch(/if \(recordShared\(i\)\) out\.add\(i\.hash\)/);
		expect(src).toMatch(/isOwnCurrentScene\(doc, hash, itemsByHash\(hash\), isScenePrivateHere\)/);
		expect(src).toMatch(/levelItems\(\)\.filter\(ownOffer\)/);
	});
});

describe('"Files you add: always share" and a file received by push', () => {
	const pushedIn = { id: 'r3', hash: 'h3', sharedBy: { id: 'host-1', name: 'Host' } };
	const ours = { id: 'r4', hash: 'h4' };
	it('Only people in that scene: the sweep leaves a received file undecided', () => {
		expect(sweepListing(pushedIn, true)).toBe(null);
	});
	it('our own file stays the person\'s choice under either value', () => {
		expect(sweepListing(ours, true)).toEqual({ sceneShare: false });
		expect(sweepListing(ours, false)).toEqual({ sceneShare: false });
	});
	it('Whole session lists a received file as a scene share, so a later switch takes it back', () => {
		expect(sweepListing(pushedIn, false)).toEqual({ sceneShare: true });
		const listed = { ...pushedIn, share: 'mine', sceneShare: true };
		expect(fileSharedFor([listed], 'h3', true)).toBe(false);
	});
	it('the sweep itself asks sweepListing with the room setting', () => {
		const src = readFileSync(new URL('../../src/lib/sharedLibrary.js', import.meta.url), 'utf8');
		const body = src.slice(src.indexOf('function sweepInheritance()'), src.indexOf('publishMine();', src.indexOf('function sweepInheritance()')));
		expect(body).toMatch(/const roomOnly = sceneFilesRoomOnly\(\)/);
		expect(body).toMatch(/sweepListing\([^)]*item[^)]*\)?, roomOnly\)/);
		expect(body).toMatch(/if \(!listing\) continue;/);
	});
});

describe('Bulk answers under Files added to a scene', () => {
	const recv = { id: 'b1', hash: 'hb1', sharedBy: { id: 'p2', name: 'Guest' } };
	const own = { id: 'b2', hash: 'hb2' };
	const src = readFileSync(new URL('../../src/lib/sharedLibrary.js', import.meta.url), 'utf8');
	const body = (/** @type {string} */ fn, /** @type {string} */ end) => src.slice(src.indexOf(fn), src.indexOf(end, src.indexOf(fn)));
	it('Only people in that scene: Share all and the ask strip list our own files, never a received one', () => {
		expect(bulkListings([recv, own], true)).toEqual([{ item: own, sceneShare: false }]);
	});
	it('Whole session: a received file is listed as a scene share', () => {
		expect(bulkListings([recv, own], false)).toEqual([
			{ item: recv, sceneShare: true },
			{ item: own, sceneShare: false }
		]);
	});
	it('Share all goes through bulkListings with the room setting and writes sceneShare', () => {
		const b = body('export function shareAllLocal()', 'publishMine(true);');
		expect(b).toMatch(/bulkListings\([^;]*sceneFilesRoomOnly\(\)\)/);
		expect(b).toMatch(/sceneShare: sceneShare \|\| undefined/);
	});
	it('the ask strip skips received files under the scene-only value, and its Share follows bulkListings', () => {
		expect(body('function askCandidates(', 'return true;')).toMatch(/if \(roomOnly && [^)]*\(i\)\.sharedBy\) return false;/);
		expect(body('export function resolveShareAsk(', 'return n;')).toMatch(/bulkListings\([^;]*sceneFilesRoomOnly\(\)\)/);
	});
});
