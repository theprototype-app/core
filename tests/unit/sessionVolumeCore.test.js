// @ts-nocheck — fixture rows; the module under test is typed
// Roadmap 56 C13 — the session volume's pure rules: what each share scope shows, the 50 MB pull
// confirm, and the Save project dialog's model (addendum 2026-10-28f).
import { describe, it, expect } from 'vitest';
import {
	SHARE_SCOPES,
	DEFAULT_SHARE_SCOPE,
	normalizeShareScope,
	volumeProjection,
	projectionHas,
	BIG_PULL_BYTES,
	needsPullConfirm,
	pullQuestion,
	formatBytes,
	totalBytes,
	sessionVolumeId,
	sessionVolumeName,
	normalizeSaveMany,
	saveDialogRows,
	resolveSaveMany,
	safeFolderTree,
	assetAnswerable,
	isCurrentProjectScene,
	isOwnCurrentScene,
	ownOffer,
	projectScenesTravel
} from '../../src/lib/sessionVolumeCore.js';

const folders = [
	{ id: 'f-art', name: 'Art', parentId: null },
	{ id: 'f-tex', name: 'Textures', parentId: 'f-art' },
	{ id: 'f-scenes', name: 'Scenes', parentId: null },
	{ id: 'f-private', name: 'Taxes', parentId: null }
];
const items = [
	{ id: 'i-scene', name: 'Castle.tpscene', kind: 'scene', folderId: 'f-scenes', hash: 'h-scene', size: 4000 },
	{ id: 'i-brick', name: 'brick.png', kind: 'image', folderId: 'f-tex', hash: 'h-brick', size: 2000 },
	{ id: 'i-song', name: 'song.mp3', kind: 'audio', folderId: null, hash: 'h-song', size: 9000 },
	{ id: 'i-other', name: 'Dungeon.tpscene', kind: 'scene', folderId: 'f-scenes', hash: 'h-other', size: 3000 },
	{ id: 'i-tax', name: 'return.pdf', kind: 'text', folderId: 'f-private', hash: 'h-tax', size: 100 }
];
const sceneHashes = ['h-scene', 'h-brick', 'h-song'];
const projectHashes = ['h-other'];
const names = (p) => p.items.map((i) => i.name).sort();

describe('share scope', () => {
	it('defaults to the current scene — never the whole library (trust boundary, 69)', () => {
		expect(DEFAULT_SHARE_SCOPE).toBe('scene');
		expect(normalizeShareScope(undefined)).toBe('scene');
		expect(normalizeShareScope('everything')).toBe('scene');
		for (const s of SHARE_SCOPES) expect(normalizeShareScope(s)).toBe(s);
	});

	it('scene: only the scene file and what it references, with only their folder chains', () => {
		const p = volumeProjection({ scope: 'scene', folders, items, sceneHashes, projectHashes });
		expect(names(p)).toEqual(['Castle.tpscene', 'brick.png', 'song.mp3']);
		expect(p.folders.map((f) => f.name).sort()).toEqual(['Art', 'Scenes', 'Textures']);
		expect(p.folders.find((f) => f.id === 'f-tex').parentId).toBe('f-art');
		expect(p.items.find((i) => i.hash === 'h-brick').size).toBe(2000);
	});

	it('project: the scene plus the project scenes and shared files', () => {
		const p = volumeProjection({ scope: 'project', folders, items, sceneHashes, projectHashes });
		expect(names(p)).toEqual(['Castle.tpscene', 'Dungeon.tpscene', 'brick.png', 'song.mp3']);
		expect(p.folders.some((f) => f.name === 'Taxes')).toBe(false);
	});

	it('library: everything, every folder', () => {
		const p = volumeProjection({ scope: 'library', folders, items, sceneHashes });
		expect(p.items).toHaveLength(5);
		expect(p.folders).toHaveLength(4);
	});

	it('none: nothing at all', () => {
		expect(volumeProjection({ scope: 'none', folders, items, sceneHashes })).toEqual({ folders: [], items: [] });
	});

	it('a file whose folder chain is broken lands at the root; never names a folder nobody offered', () => {
		const p = volumeProjection({
			scope: 'scene',
			folders: [{ id: 'f-a', name: 'A', parentId: 'f-gone' }],
			items: [{ id: 'x', name: 'x.png', kind: 'image', folderId: 'f-missing', hash: 'hx', size: 1 }],
			sceneHashes: ['hx']
		});
		expect(p.items[0].folderId).toBe(null);
		expect(p.folders).toEqual([]);
	});

	it('the host answers a pull only for a hash in the projection it sent', () => {
		const p = volumeProjection({ scope: 'scene', folders, items, sceneHashes });
		expect(projectionHas(p, 'h-brick')).toBe(true);
		expect(projectionHas(p, 'h-tax')).toBe(false);
		expect(projectionHas(p, '')).toBe(false);
	});
});

describe('bandwidth', () => {
	it('asks above ~50 MB, not at or below', () => {
		expect(BIG_PULL_BYTES).toBe(50 * 1024 * 1024);
		expect(needsPullConfirm(BIG_PULL_BYTES)).toBe(false);
		expect(needsPullConfirm(BIG_PULL_BYTES + 1)).toBe(true);
		expect(needsPullConfirm(3 * 1024 * 1024)).toBe(false);
	});
	it('a Copy selection is judged by its total', () => {
		const rows = [{ size: 20 * 1048576 }, { size: 20 * 1048576 }, { size: 20 * 1048576 }];
		expect(needsPullConfirm(totalBytes(rows))).toBe(true);
		expect(needsPullConfirm(totalBytes(rows.slice(0, 2)))).toBe(false);
	});
	it('says how much and from whom', () => {
		expect(pullQuestion(72 * 1048576, 'AB12')).toBe('Download 72 MB from AB12?');
		expect(formatBytes(1536)).toBe('2 KB');
		expect(formatBytes(1)).toBe('1 byte');
		expect(formatBytes(1.5 * 1048576)).toBe('1.5 MB');
	});
});

describe('volume namespace', () => {
	it('the id can never carry the vol: separator', () => {
		expect(sessionVolumeId('ab:cd/ef')).toBe('session-abcdef');
		expect(sessionVolumeId('AB12-x_y')).toBe('session-AB12-x_y');
		expect(sessionVolumeName('AB12')).toBe("AB12's session");
	});
});

describe('Save project with several libraries open', () => {
	const own = { id: 'library', kind: 'library', name: 'My Library', active: false, canSave: true };
	const sess = { id: 'session-h', kind: 'session', name: "H's session", active: true, canSave: true };
	const viewerSess = { ...sess, canSave: false, reason: "View-only in H's session" };
	const cleanMount = { id: 'm1', kind: 'mount', name: 'Old', active: false, canSave: false, reason: 'No unsaved changes' };

	it('the setting defaults to Ask', () => {
		expect(normalizeSaveMany(undefined)).toBe('ask');
		expect(normalizeSaveMany('nope')).toBe('ask');
		expect(normalizeSaveMany('active')).toBe('active');
		expect(normalizeSaveMany('all')).toBe('all');
	});

	it('one library: saved straight away, no dialog, whatever the setting', () => {
		for (const s of ['ask', 'active', 'all'])
			expect(resolveSaveMany(s, [{ ...own, active: true }])).toEqual({ dialog: false, save: ['library'] });
	});

	it('several + Ask: the dialog', () => {
		expect(resolveSaveMany('ask', [own, sess])).toEqual({ dialog: true, save: [] });
	});

	it('several + Save the active one: only the active one', () => {
		expect(resolveSaveMany('active', [own, sess, cleanMount])).toEqual({ dialog: false, save: ['session-h'] });
		expect(resolveSaveMany('active', [own, viewerSess])).toEqual({ dialog: false, save: [] });
	});

	it('several + Save all I can: every saveable one', () => {
		expect(resolveSaveMany('all', [own, viewerSess, cleanMount])).toEqual({ dialog: false, save: ['library'] });
	});

	it('dialog rows: the active one pre-checked, unsaveable ones disabled with the reason', () => {
		const rows = saveDialogRows([own, viewerSess, cleanMount, { ...sess, id: 'session-2', active: false }]);
		expect(rows.map((r) => [r.id, r.checked, r.disabled])).toEqual([
			['library', false, false],
			['session-h', false, true],
			['m1', false, true],
			['session-2', false, false]
		]);
		expect(rows[1].reason).toMatch(/View-only/);
		expect(rows.map((r) => r.where)).toEqual(['This device', 'Save on host', 'Mounted project', 'Save on host']);
		expect(saveDialogRows([own, sess]).find((r) => r.id === 'session-h').checked).toBe(true);
	});
});

describe('safeFolderTree', () => {
	it('keeps an ordinary tree as it is', () => {
		const rows = [{ id: 'a', parentId: null }, { id: 'b', parentId: 'a' }];
		expect(safeFolderTree(rows)).toEqual(rows);
	});
	it('one row per id, and every parent chain ends', () => {
		const out = safeFolderTree([{ id: 'a', parentId: 'a' }, { id: 'a', parentId: null }, { id: 'b', parentId: 'c' }, { id: 'c', parentId: 'b' }]);
		expect(out.map((f) => f.id)).toEqual(['a', 'b', 'c']);
		for (const f of out) {
			let at = f.parentId;
			for (let n = 0; at != null; n++) {
				expect(n).toBeLessThan(5);
				at = out.find((x) => x.id === at)?.parentId ?? null;
			}
		}
	});
	it('a very deep chain is cut', () => {
		const rows = Array.from({ length: 200 }, (_, i) => ({ id: 'f' + i, parentId: i ? 'f' + (i - 1) : null }));
		expect(safeFolderTree(rows).find((f) => f.id === 'f199').parentId).toBe(null);
	});
});

describe('assetAnswerable', () => {
	it('refuses what nothing vouches for', () => {
		expect(assetAnswerable({})).toBe(false);
		expect(assetAnswerable(undefined)).toBe(false);
		expect(assetAnswerable({ shared: false, inScope: false, inScene: false, sceneOpen: true })).toBe(false);
	});
	it('answers a shared file and a file in the current scope', () => {
		expect(assetAnswerable({ shared: true })).toBe(true);
		expect(assetAnswerable({ inScope: true })).toBe(true);
	});
	it('answers a scene file unless the scene is private', () => {
		expect(assetAnswerable({ inScene: true, sceneOpen: true })).toBe(true);
		expect(assetAnswerable({ inScene: true, sceneOpen: false })).toBe(false);
		expect(assetAnswerable({ inScene: false, sceneOpen: true })).toBe(false);
	});
});

describe('current project scenes', () => {
	const doc = { scenes: { Hunt: { history: ['h-hunt-1', 'h-hunt-2'] }, Lobby: { history: ['h-lobby'] } }, items: [] };
	it('knows the current version of each scene, and nothing else', () => {
		expect(isCurrentProjectScene(doc, 'h-hunt-2')).toBe(true);
		expect(isCurrentProjectScene(doc, 'h-lobby')).toBe(true);
		expect(isCurrentProjectScene(doc, 'h-hunt-1')).toBe(false); // an older version
		expect(isCurrentProjectScene(doc, 'h-tax')).toBe(false);
		expect(isCurrentProjectScene(doc, '')).toBe(false);
		expect(isCurrentProjectScene(null, 'h-hunt-2')).toBe(false);
		expect(isCurrentProjectScene({ scenes: { Bad: { history: 'h-hunt-2' } } }, 'h-hunt-2')).toBe(false);
		expect(isCurrentProjectScene({ scenes: { Empty: { history: [] } } }, undefined)).toBe(false);
	});
	it('travels only our own scene file of that name, whatever entries the union adds', () => {
		const hunt = { id: 'r1', hash: 'h-hunt-2', name: 'Hunt.tpscene', kind: 'scene' };
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [hunt])).toBe(true);
		// an entry somebody invented, ending on a file of ours that is not that scene
		const invented = { scenes: { ...doc.scenes, Invented: { history: ['h-note'] }, Other: { history: ['h-hunt-1'] } } };
		expect(isOwnCurrentScene(invented, 'h-note', [{ id: 'r2', hash: 'h-note', name: 'note.txt', kind: 'text' }])).toBe(false);
		expect(isOwnCurrentScene(invented, 'h-hunt-1', [{ id: 'r3', hash: 'h-hunt-1', name: 'Hunt.tpscene', kind: 'scene' }])).toBe(false);
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [])).toBe(false);
	});
	it("a row's card named like a scene is not our scene; nor is a scene kept private here", () => {
		const card = { id: 'c1', hash: 'h-hunt-2', name: 'Hunt.tpscene', kind: 'scene', share: 'peer' };
		expect(ownOffer(card)).toBe(false);
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [card])).toBe(false);
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [{ ...card, heldBytes: 'h-hunt-2', sharedBy: { id: 'g1', name: 'G' } }])).toBe(false);
		// a scene somebody sent us travels on (relay)
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [{ ...card, sharedBy: { id: 'g1', name: 'G' } }])).toBe(true);
		const ours = { id: 'r1', hash: 'h-hunt-2', name: 'Hunt.tpscene', kind: 'scene' };
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [ours], (n) => n === 'Hunt')).toBe(false);
		expect(isOwnCurrentScene(doc, 'h-hunt-2', [ours], (n) => n === 'Lobby')).toBe(true);
	});
	it('travel under every scope that shows anything, never at None or from a private scene', () => {
		for (const s of ['scene', 'project', 'library']) expect(projectScenesTravel(s, false)).toBe(true);
		expect(projectScenesTravel(undefined, false)).toBe(true);
		expect(projectScenesTravel('none', false)).toBe(false);
		for (const s of SHARE_SCOPES) expect(projectScenesTravel(s, true)).toBe(false);
	});
});

describe('narrowing the share scope: the check a running send asks again', () => {
	// a send to a guest goes on only while projectionHas(<the guest's projection NOW>, hash) holds
	const allowed = (scope, hash) => projectionHas(volumeProjection({ scope, folders, items, sceneHashes, projectHashes }), hash);
	it('every narrowing takes away what the wider scope gave', () => {
		const cases = [
			['library', 'project', 'h-tax'],
			['library', 'scene', 'h-other'],
			['project', 'scene', 'h-other'],
			['library', 'none', 'h-scene'],
			['project', 'none', 'h-scene'],
			['scene', 'none', 'h-brick']
		];
		for (const [from, to, hash] of cases) {
			expect(allowed(from, hash), from + ' shares ' + hash).toBe(true);
			expect(allowed(to, hash), to + ' no longer shares ' + hash).toBe(false);
		}
	});
	it('a file the narrower scope still shares keeps going', () => {
		for (const scope of ['library', 'project', 'scene']) expect(allowed(scope, 'h-brick')).toBe(true);
	});
});

// Card editor gap (b): "My files in a scene: Only ones I added or shared"
import { sceneRefTrusted, sceneRefQuestionText, REF_QUESTION_MAX, refusedAsUnvouched, assetAnswerable as answerable } from '../../src/lib/sessionVolumeCore.js';

describe('scene references this device vouches for', () => {
	const none = new Set();
	it('setting off: the scene naming a file is enough, as before', () => {
		expect(sceneRefTrusted({ strict: false, hash: 'h', vouched: none, allowed: none })).toBe(true);
	});
	it('setting on: only a vouched file or one the person said Send for', () => {
		expect(sceneRefTrusted({ strict: true, hash: 'h', vouched: none, allowed: none })).toBe(false);
		expect(sceneRefTrusted({ strict: true, hash: 'h', vouched: new Set(['h']), allowed: none })).toBe(true);
		expect(sceneRefTrusted({ strict: true, hash: 'h', vouched: none, allowed: new Set(['h']) })).toBe(true);
		expect(sceneRefTrusted({ strict: true, hash: 'other', vouched: new Set(['h']), allowed: new Set(['g']) })).toBe(false);
		expect(sceneRefTrusted({ strict: true, hash: '', vouched: new Set(['']), allowed: none })).toBe(false);
	});
	it('a held-back reference is refused, and is the one refusal the person is asked about', () => {
		const held = { inScene: false, refHeld: true, sceneOpen: true };
		expect(answerable(held)).toBe(false);
		expect(refusedAsUnvouched(held)).toBe(true);
	});
	it('no question when something else answers it, the scene is private, nothing names it, or under This project', () => {
		expect(refusedAsUnvouched({ shared: true, refHeld: true, sceneOpen: true })).toBe(false);
		expect(refusedAsUnvouched({ inScope: true, refHeld: true, sceneOpen: true })).toBe(false);
		expect(refusedAsUnvouched({ refHeld: true, sceneOpen: false })).toBe(false);
		expect(refusedAsUnvouched({ refHeld: false, sceneOpen: true })).toBe(false);
		expect(refusedAsUnvouched({ projectOnly: true, refHeld: true, sceneOpen: true })).toBe(false);
		expect(refusedAsUnvouched(null)).toBe(false);
	});
	it('refHeld alone never answers', () => {
		expect(answerable({ refHeld: true, sceneOpen: true })).toBe(false);
	});
	it('the question names every file it covers', () => {
		expect(sceneRefQuestionText(['notes.txt'])).toBe('The scene uses "notes.txt", which you have not shared. If you did not add it, an Editor did. Share it with this session?');
		expect(sceneRefQuestionText(['a.png', 'b.glb', 'c.txt'])).toBe('The scene uses 3 files you have not shared: "a.png", "b.glb", "c.txt". If you did not add them, an Editor did. Share them with this session?');
		expect(REF_QUESTION_MAX).toBe(3);
		expect(sceneRefQuestionText(['x'.repeat(200)]).length).toBeLessThan(200);
		expect(sceneRefQuestionText([])).toContain('a file');
		expect(sceneRefQuestionText(['a', 'b'])).not.toMatch(/\u2014/);
	});
});
