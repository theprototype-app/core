// @ts-nocheck — fixture rows; the module under test is typed
// Session projects P1: the project's rows by folder id, the "This project" scope, rename / move-out / path
// tricks / same-hash Library records, the first-join question, Connect's Work in and the guest's away state.
import { describe, it, expect } from 'vitest';
import {
	lookalikeKey,
	vouchedHashes,
	sceneOwnFiles,
	cleanBefore,
	cleanRecord as cleanRecordR2,
	createCopyQuestions,
	copyQuestionText,
	projectRows,
	projectHashSet,
	projectRoot,
	inProjectFolder,
	missingSceneHashes,
	projectName,
	projectNameForScene,
	validProjectId,
	cleanRecord,
	shouldAskMakeProject,
	markAsked,
	workInChoices,
	resumesProject,
	hostAway,
	awayLabel,
	cleanVolumeProject,
	projectOfFolder,
	peerPlacementAllowed,
	neverShared,
	fallbackShareScope,
	projectVolumeName,
	freeRootName,
	returnsAs,
	sweepPlan
} from '../../src/lib/sessionProjectCore.js';
import { volumeProjection, assetAnswerable, normalizeShareScope, projectScenesTravel, SHARE_SCOPE_LABELS } from '../../src/lib/sessionVolumeCore.js';

const PID = 'p-1111-2222-3333';
const OTHER = 'p-9999-8888-7777';

function lib() {
	return {
		folders: [
			{ id: 'root', name: 'Castle', parentId: null, project: PID },
			{ id: 'tex', name: 'Textures', parentId: 'root' },
			{ id: 'deep', name: 'Deep', parentId: 'tex' },
			{ id: 'other', name: 'Secret plans', parentId: null, project: OTHER },
			{ id: 'misc', name: 'Misc', parentId: null }
		],
		items: [
			{ id: 'a', name: 'Castle.tpscene', kind: 'scene', folderId: 'root', hash: 'h-scene', size: 10 },
			{ id: 'b', name: 'brick.png', kind: 'image', folderId: 'tex', hash: 'h-brick', size: 20 },
			{ id: 'c', name: 'moss.png', kind: 'image', folderId: 'deep', hash: 'h-moss', size: 30 },
			{ id: 'd', name: 'diary.txt', kind: 'text', folderId: null, hash: 'h-diary', size: 5 },
			{ id: 'e', name: 'plan.txt', kind: 'text', folderId: 'other', hash: 'h-plan', size: 5 },
			{ id: 'f', name: 'brick copy.png', kind: 'image', folderId: 'misc', hash: 'h-brick', size: 20 }
		]
	};
}

describe('projectRows', () => {
	it('shows only the subtree, by folder id, the root flattened', () => {
		const r = projectRows({ ...lib(), projectId: PID });
		expect(r.items.map((i) => i.id).sort()).toEqual(['a', 'b', 'c']);
		expect(r.folders.map((f) => f.id).sort()).toEqual(['deep', 'tex']);
		expect(r.folders.find((f) => f.id === 'tex').parentId).toBe(null);
		expect(r.items.find((i) => i.id === 'a').folderId).toBe(null);
		// no name outside the project travels
		const text = JSON.stringify(r.items) + JSON.stringify(r.folders);
		for (const word of ['Secret plans', 'plan.txt', 'diary.txt', 'Misc', 'brick copy.png']) expect(text).not.toContain(word);
	});
	it('a same-hash Library record is not shown; its project twin is', () => {
		const r = projectRows({ ...lib(), projectId: PID });
		expect(r.items.filter((i) => i.hash === 'h-brick').map((i) => i.id)).toEqual(['b']);
	});
	it('rename changes nothing, a move out takes the file out', () => {
		const l = lib();
		l.folders[0].name = 'Fortress';
		l.items[1].name = 'wall.png';
		expect(projectHashSet({ ...l, projectId: PID }).has('h-brick')).toBe(true);
		l.items[1].folderId = 'misc';
		expect(projectRows({ ...l, projectId: PID }).items.map((i) => i.id)).not.toContain('b');
		l.folders[1].parentId = null; // the Textures folder moved out
		expect(projectRows({ ...l, projectId: PID }).items.map((i) => i.id)).toEqual(['a']);
	});
	it('path tricks: a folder NAMED like the project, a twin stamp, a cycle, a dangling parent', () => {
		const l = lib();
		l.folders.push({ id: 'fake', name: 'Castle', parentId: null });
		l.items.push({ id: 'g', name: 'x.png', folderId: 'fake', hash: 'h-x' });
		expect(projectHashSet({ ...l, projectId: PID }).has('h-x')).toBe(false);
		// a second folder with the same stamp: no root at all (nothing shown, never more)
		const twin = lib();
		twin.folders.push({ id: 'twin', name: 'Castle', parentId: null, project: PID });
		expect(projectRoot(twin.folders, PID)).toBe(null);
		expect(projectRows({ ...twin, projectId: PID }).items).toEqual([]);
		// a cycle never hangs and never joins
		const cyc = lib();
		cyc.folders.push({ id: 'x1', name: 'x1', parentId: 'x2' }, { id: 'x2', name: 'x2', parentId: 'x1' });
		cyc.items.push({ id: 'h', name: 'loop.png', folderId: 'x1', hash: 'h-loop' });
		expect(projectHashSet({ ...cyc, projectId: PID }).has('h-loop')).toBe(false);
		expect(inProjectFolder(cyc.folders, PID, 'ghost')).toBe(false);
		expect(inProjectFolder(cyc.folders, PID, 'deep')).toBe(true);
	});
	it('a bad or missing project id shows nothing', () => {
		expect(projectRows({ ...lib(), projectId: '' }).items).toEqual([]);
		expect(projectRows({ ...lib(), projectId: 'a:b/../c' }).items).toEqual([]);
		expect(projectRows({ ...lib(), projectId: 'p-0000-0000-0000' }).items).toEqual([]);
	});
});

describe('"This project" scope', () => {
	it('is a known scope with its label', () => {
		expect(normalizeShareScope('thisProject')).toBe('thisProject');
		expect(SHARE_SCOPE_LABELS.thisProject).toBe('This project');
	});
	it('volumeProjection shows the project rows only, never the wider Library without a project', () => {
		const p = volumeProjection({ scope: 'thisProject', ...lib(), projectId: PID, sceneHashes: ['h-diary'] });
		expect(p.items.map((i) => i.id).sort()).toEqual(['a', 'b', 'c']);
		expect(volumeProjection({ scope: 'thisProject', ...lib(), sceneHashes: ['h-diary'] }).items).toEqual([]);
	});
	it('assetAnswerable: only a project record says yes', () => {
		expect(assetAnswerable({ projectOnly: true, shared: true, inScene: true, sceneOpen: true, inScope: true })).toBe(false);
		expect(assetAnswerable({ projectOnly: true, inProject: true, guest: true })).toBe(true);
		// the other scopes keep 2.3.0's rule
		expect(assetAnswerable({ shared: true })).toBe(true);
	});
	it('project scenes elsewhere do not travel under it', () => {
		expect(projectScenesTravel('thisProject', false)).toBe(false);
		expect(projectScenesTravel('scene', false)).toBe(true);
	});
	it('scene hashes the project lacks are found for the copy-in', () => {
		expect(missingSceneHashes(['h-scene', 'h-diary', 'h-diary', ''], projectHashSet({ ...lib(), projectId: PID }))).toEqual(['h-diary']);
	});
});

describe('names and ids', () => {
	it('names are one bounded line', () => {
		expect(projectName('  Big\n\tCastle ')).toBe('Big Castle');
		expect(projectName('')).toBe('Project');
		expect(projectName('x'.repeat(500)).length).toBe(120);
		expect(projectNameForScene('Castle.tpscene')).toBe('Castle');
	});
	it('ids carry no separator', () => {
		expect(validProjectId(PID)).toBe(true);
		for (const bad of ['', 'a:b', 'short', '../../x', 'x'.repeat(65), 12]) expect(validProjectId(bad)).toBe(false);
	});
});

describe('first join, Work in, rejoin', () => {
	it('asks on the first guest only, once per room', () => {
		expect(shouldAskMakeProject({ room: 'host-1', guestsBefore: 0, record: null })).toBe(true);
		expect(shouldAskMakeProject({ room: 'host-1', guestsBefore: 1, record: null })).toBe(false);
		const asked = markAsked(null, 'host-1');
		expect(shouldAskMakeProject({ room: 'host-1', guestsBefore: 0, record: asked })).toBe(false);
		expect(shouldAskMakeProject({ room: 'host-2', guestsBefore: 0, record: asked })).toBe(true);
		// a project already working in this room (host reload inside the window): no question
		expect(shouldAskMakeProject({ room: 'host-1', guestsBefore: 0, record: { id: PID, name: 'Castle', room: 'host-1' } })).toBe(false);
	});
	it('Work in defaults to the remembered project while its root is there', () => {
		const rec = { id: PID, name: 'Castle', room: 'host-old' };
		expect(workInChoices(rec, lib().folders)).toEqual({ options: ['open', 'new', 'library'], value: 'open', name: 'Castle' });
		expect(workInChoices(rec, lib().folders.filter((f) => f.id !== 'root')).value).toBe('library');
		expect(workInChoices(null, lib().folders).options).toEqual(['new', 'library']);
		expect(workInChoices({ ...rec, off: true }, lib().folders).value).toBe('library');
	});
	it('the remembered project is picked up while its root is there and Library was not picked', () => {
		const rec = { id: PID, name: 'Castle', room: 'host-old' };
		expect(resumesProject(rec, lib().folders)).toBe(true);
		expect(resumesProject({ ...rec, off: true }, lib().folders)).toBe(false);
		expect(resumesProject(rec, lib().folders.filter((f) => f.id !== 'root'))).toBe(false);
		expect(resumesProject(null, lib().folders)).toBe(false);
	});
	it('cleanRecord drops junk', () => {
		expect(cleanRecord({ id: 'a:b', name: 'x' })).toBe(null);
		expect(cleanRecord({ id: PID, name: 'C', room: 5, at: 'x' })).toEqual({ id: PID, name: 'C', room: null, at: 0, asked: [], off: false });
	});
	it('the host is away only past the rejoin window', () => {
		expect(hostAway(null, 1000, 120000)).toBe(false);
		expect(hostAway(0, 120000, 120000)).toBe(false);
		expect(hostAway(0, 120001, 120000)).toBe(true);
		expect(awayLabel('Sam')).toBe('Sam is away');
	});
	it('a volume index project is an id and a name only', () => {
		expect(cleanVolumeProject({ id: PID, name: 'Castle', extra: 'x' })).toEqual({ id: PID, name: 'Castle' });
		expect(cleanVolumeProject({ id: 'bad:id', name: 'Castle' })).toBe(null);
		expect(cleanVolumeProject({ id: PID })).toBe(null);
	});
});

describe('sharing placement checks (fix lane)', () => {
	it('a peer row never puts a record into a project it is not already inside', () => {
		const { folders } = lib();
		expect(projectOfFolder(folders, 'deep')).toBe(PID);
		expect(projectOfFolder(folders, 'misc')).toBe('');
		expect(projectOfFolder(folders, null)).toBe('');
		// a Library-root file or a private folder moved into the project: refused
		expect(peerPlacementAllowed(folders, null, 'tex')).toBe(false);
		expect(peerPlacementAllowed(folders, 'misc', 'root')).toBe(false);
		// another project's folder into this one: refused
		expect(peerPlacementAllowed(folders, 'other', 'deep')).toBe(false);
		// inside the same project, out of it, or anywhere outside projects: the row's
		expect(peerPlacementAllowed(folders, 'tex', 'deep')).toBe(true);
		expect(peerPlacementAllowed(folders, 'tex', null)).toBe(true);
		expect(peerPlacementAllowed(folders, null, 'misc')).toBe(true);
		// a second folder with the same stamp makes no project root, so nothing is inside one
		const twin = [...folders, { id: 'fake', name: 'x', parentId: null, project: PID }];
		expect(projectOfFolder(twin, 'deep')).toBe('');
	});
	it('a record nobody shared is not a peer row\'s to move, mark or rewrite', () => {
		expect(neverShared({ id: 'a' })).toBe(true);
		expect(neverShared({ id: 'a', share: 'no' })).toBe(true);
		expect(neverShared({ id: 'a', share: 'peer' })).toBe(false);
		expect(neverShared({ id: 'a', share: 'mine' })).toBe(false);
		expect(neverShared({ id: 'a', wasShared: true })).toBe(false);
		expect(neverShared({ id: 'a', sharedBy: { id: 'p' } })).toBe(false);
		expect(neverShared(null)).toBe(false);
	});
});

describe('project scope keeps the host\'s choices (fix lane)', () => {
	it('"This project" with no project falls back to the scope from before, else nothing', () => {
		expect(fallbackShareScope(null)).toBe('none');
		expect(fallbackShareScope({ id: PID })).toBe('none');
		expect(fallbackShareScope({ prev: 'scene' })).toBe('scene');
		expect(fallbackShareScope({ prev: 'library' })).toBe('library');
		expect(fallbackShareScope({ prev: 'thisProject' })).toBe('none');
		expect(fallbackShareScope({ prev: 'everything' })).toBe('none');
		expect(cleanRecord({ id: PID, name: 'C', prev: 'scene' }).prev).toBe('scene');
		expect('prev' in cleanRecord({ id: PID, name: 'C', prev: 'x' })).toBe(false);
	});
	it('the scene sweep asks about a file a guest pointed the scene at, and copies only what the host vouches for', () => {
		const held = (/** @type {string} */ h) => h !== 'h-guest-only';
		const plan = sweepPlan({
			scene: ['h-scene', 'h-own', 'h-library', 'h-guest-only', 'h-said-no'],
			have: new Set(['h-scene']),
			vouched: new Set(['h-scene', 'h-own']),
			answered: new Set(['h-said-no']),
			asking: new Set(),
			held
		});
		expect(plan.copy).toEqual(['h-own']);
		expect(plan.ask).toEqual(['h-library']);
		// a question already open covers it: no second one
		expect(sweepPlan({ scene: ['h-library'], have: new Set(), vouched: new Set(), answered: new Set(), asking: new Set(['h-library']), held }).ask).toEqual([]);
	});
	it('"This project" answers only the guests it was sent to, and the room setting holds', () => {
		const base = { projectOnly: true, inProject: true, guest: true };
		expect(assetAnswerable(base)).toBe(true);
		expect(assetAnswerable({ ...base, guest: false })).toBe(false);
		expect(assetAnswerable({ ...base, inProject: false })).toBe(false);
		// a guest in another scene under "Only people in that scene": a hand share only
		expect(assetAnswerable({ ...base, elsewhere: true })).toBe(false);
		expect(assetAnswerable({ ...base, elsewhere: true, handShared: true })).toBe(true);
		// the wider facts never widen it
		expect(assetAnswerable({ projectOnly: true, shared: true, inScope: true, inScene: true, sceneOpen: true })).toBe(false);
	});
	it('a project volume is named for the project only when that cannot pass for something else', () => {
		expect(projectVolumeName('Castle', 'Ana')).toBe('Castle');
		expect(projectVolumeName('Library', 'Ana')).toBe("Library · Ana's session");
		expect(projectVolumeName('library ', 'Ana')).toBe("library · Ana's session");
		expect(projectVolumeName("Ben's session", 'Ana')).toBe("Ben's session · Ana's session");
		expect(projectVolumeName('Castle', 'Ana', ["Castle"])).toBe("Castle · Ana's session");
		expect(projectVolumeName('<b>x</b>', 'Ana')).toBe('<b>x</b>'); // text, drawn as text
	});
	it('copies from a project volume get a new root folder name', () => {
		const folders = [{ id: '1', name: 'Castle', parentId: null }, { id: '2', name: 'Castle (2)', parentId: null }, { id: '3', name: 'Moat', parentId: '1' }];
		expect(freeRootName(folders, 'Castle')).toBe('Castle (3)');
		expect(freeRootName(folders, 'Moat')).toBe('Moat');
		expect(freeRootName([], 'Castle')).toBe('Castle');
	});
	it('only the same host brings a greyed project volume back', () => {
		const away = { id: 'vol:A', peerId: 'A', away: true, project: { id: PID, name: 'Castle' } };
		expect(returnsAs(away, { id: PID }, 'vol:A2', 'A')).toBe(true);
		expect(returnsAs(away, { id: PID }, 'vol:B', 'B')).toBe(false);
		expect(returnsAs(away, { id: OTHER }, 'vol:A2', 'A')).toBe(false);
		expect(returnsAs({ ...away, away: false }, { id: PID }, 'vol:A2', 'A')).toBe(false);
		expect(returnsAs(away, null, 'vol:A2', 'A')).toBe(false);
	});
});

describe('sharing placement checks, round 2', () => {
	const PIDR = '11111111-2222-4333-8444-555555555555';
	it("keeps the scene's files from before the first guest with the record (a reload keeps them)", () => {
		const rec = cleanRecordR2({ id: PIDR, name: 'Castle', before: { room: 'R', hashes: ['a', 'b', 7, 'x'.repeat(200)] } });
		expect(rec.before).toEqual({ room: 'R', hashes: ['a', 'b'] });
		expect(cleanRecordR2({ before: { room: 'R', hashes: ['a'] } })?.before?.room).toBe('R');
		expect(cleanBefore({ room: '', hashes: [] })).toBe(null);
		expect(cleanBefore({ room: 'R', hashes: Array.from({ length: 3000 }, (_, i) => 'h' + i) }).hashes.length).toBe(2000);
	});
	it('vouches only for the files from before the guests once a guest came, linked or not', () => {
		const scene = ['file', 'own', 'guestSet'];
		const sceneFile = ['file'];
		const before = { room: 'R', hashes: ['file', 'own'] };
		// after a reload: nobody linked yet, the record remembers the room had guests
		expect([...vouchedHashes({ room: 'R', linked: false, before, scene, sceneFile })].sort()).toEqual(['file', 'own']);
		expect([...vouchedHashes({ room: 'R', linked: true, before, scene, sceneFile })].sort()).toEqual(['file', 'own']);
		// linked with nothing known: the scene's own file only
		expect([...vouchedHashes({ room: 'R', linked: true, before: null, scene, sceneFile })]).toEqual(['file']);
		// no guest ever in this room and nobody linked: every edit is the host's
		expect([...vouchedHashes({ room: 'R2', linked: false, before, scene, sceneFile })].sort()).toEqual(['file', 'guestSet', 'own']);
	});
	it('a copy question is frozen: a press copies only what it named, once, and not after it lapsed', () => {
		let t = 0;
		const q = createCopyQuestions({ now: () => t, ttl: 1000, gap: 100 });
		const a = q.offer(['h1']);
		expect(a.hashes).toEqual(['h1']);
		expect(q.offer(['h2'])).toBe(null); // one at a time: h2 waits for a new question
		expect(q.covered('h2')).toBe(false);
		expect(q.settle(a.id, true)).toEqual(['h1']);
		expect(q.settle(a.id, true)).toBe(null); // a second press (the history's button) does nothing
		expect(q.offer(['h2'])).toBe(null); // too soon after the last question
		t = 200;
		const b = q.offer(['h1', 'h2']);
		expect(b.hashes).toEqual(['h2']); // h1 was answered
		t = 2000;
		expect(q.settle(b.id, true)).toBe(null); // lapsed: counts as Not now
		expect(q.covered('h2')).toBe(true);
		const c = q.offer(['h3']);
		expect(q.settle(c.id, false)).toEqual([]);
		expect(q.covered('h3')).toBe(true);
	});
	it('the question names every file it covers', () => {
		expect(copyQuestionText(['a.txt'], 'Castle')).toBe('The scene now uses "a.txt" from your Library. Copy into "Castle" so guests get it?');
		expect(copyQuestionText(['a', 'b', 'c', 'd', 'e'], 'C')).toContain('"a", "b", "c" and 2 more (5 files)');
	});
});

describe('sharing placement checks, round 2: lookalike volume names', () => {
	it('a name that only LOOKS like a reserved root or a session still gets the host after it', () => {
		const zw = String.fromCharCode(0x200b);
		const curly = String.fromCharCode(0x2019);
		const fullL = String.fromCharCode(0xff2c); // full-width L
		expect(projectVolumeName('Li' + zw + 'brary', 'Ana')).toBe("Library · Ana's session");
		expect(projectVolumeName(fullL + 'ibrary', 'Ana')).toContain("· Ana's session");
		expect(projectVolumeName('Bo' + curly + 's session', 'Ana')).toContain("· Ana's session");
		expect(projectVolumeName('Castle', 'Ana', ['Cas' + zw + 'tle'])).toBe("Castle · Ana's session");
		expect(projectVolumeName('Castle', 'Ana', ['Tower'])).toBe('Castle');
		expect(lookalikeKey(' A' + String.fromCharCode(0x202e) + 'B ')).toBe('ab');
	});
});

// Session projects P2: the guest's copy follows the host's project (3-way compare against the last agreed hashes).
import {
	projectFolderName, syncPlan, syncBudget, cleanSyncRecord, cleanSyncFiles, validSyncNonce, validSyncPub, syncSignText, newSyncKeyPair, syncSign, syncVerify, syncAskKey, syncQuestionText,
	syncDoneText, syncWaitingText, syncOtherHostText, syncNotPrivateText, syncHostLine, syncFilesDigest, privateCopyRoot, syncPullMs, readsAsBackups, syncFileName, plainName, backupName, SYNC_FILES_MAX,
	SYNC_UNKNOWN_BYTES, SYNC_TAKE_LABEL
} from '../../src/lib/sessionProjectCore.js';

describe('session projects P2: syncPlan', () => {
	const NONCE = 'a'.repeat(32);
	const PUB = 'B' + 'A'.repeat(86) + '=';
	const mineOf = (map) => (id) => map[id] ?? null;
	const plan = (base, host, mine) => syncPlan({ base, host: new Map(Object.entries(host)), mine: mineOf(mine) });
	const empty = { update: [], add: [], settle: [], forget: [], ask: [] };
	const f = (h, l = 'L1', m = h) => ({ h, l, m: l ? m : null });

	it('nothing changed, or only the guest changed: nothing happens', () => {
		expect(plan({ f1: f('A') }, { f1: 'A' }, { L1: 'A' })).toEqual(empty);
		expect(plan({ f1: f('A') }, { f1: 'A' }, { L1: 'MINE' })).toEqual(empty);
	});
	it('host-only change updates without a question; a new host file is added', () => {
		const p = plan({ f1: f('A') }, { f1: 'B', f2: 'N' }, { L1: 'A' });
		expect(p.update).toEqual([{ id: 'f1', local: 'L1', hash: 'B' }]);
		expect(p.add).toEqual([{ id: 'f2', hash: 'N' }]);
		expect(p.ask).toEqual([]);
	});
	it('both changed asks; both changed to the same bytes only settles', () => {
		expect(plan({ f1: f('A') }, { f1: 'B' }, { L1: 'C' }).ask).toEqual([{ id: 'f1', kind: 'both', local: 'L1', hash: 'B' }]);
		const same = plan({ f1: f('A') }, { f1: 'B' }, { L1: 'B' });
		expect(same.settle).toEqual([{ id: 'f1', hash: 'B' }]);
		expect(same.ask).toEqual([]);
		expect(same.update).toEqual([]);
	});
	it('"unchanged here" means the bytes the host delivered, not the base the host named', () => {
		// the guest edited (MINE); the host named that very hash, so the base settled on it while `m` stayed A.
		// The host's next change is a question, never a silent update
		const settled = { f1: { h: 'MINE', l: 'L1', m: 'A' } };
		const next = plan(settled, { f1: 'EVIL' }, { L1: 'MINE' });
		expect(next.update).toEqual([]);
		expect(next.ask).toEqual([{ id: 'f1', kind: 'both', local: 'L1', hash: 'EVIL' }]);
		// kept mine (base moved to the host's B, `m` still A): the same
		expect(plan({ f1: { h: 'B', l: 'L1', m: 'A' } }, { f1: 'C' }, { L1: 'MINE' }).ask.length).toBe(1);
		// a record with no delivered hash is never updated silently
		expect(plan({ f1: { h: 'A', l: 'L1', m: null } }, { f1: 'B' }, { L1: 'A' }).ask.length).toBe(1);
		// the host's stated base differs from what arrived (m): still an update while mine is what arrived
		expect(plan({ f1: { h: 'SAID', l: 'L1', m: 'GOT' } }, { f1: 'B' }, { L1: 'GOT' }).update.length).toBe(1);
	});
	it('host deleted: asks while the guest still holds the file (changed or not), forgets when it does not', () => {
		expect(plan({ f1: f('A') }, {}, { L1: 'A' }).ask).toEqual([{ id: 'f1', kind: 'deleted', local: 'L1', hash: null }]);
		expect(plan({ f1: f('A') }, {}, { L1: 'C' }).ask).toEqual([{ id: 'f1', kind: 'deleted', local: 'L1', hash: null }]);
		expect(plan({ f1: f('A') }, {}, {}).forget).toEqual(['f1']);
		expect(plan({ f1: f('A', null) }, {}, {}).forget).toEqual(['f1']);
	});
	it('a partial view (the guest is shown less than the project) deletes and forgets nothing', () => {
		const base = { f1: f('A'), f2: f('A', 'L2'), f3: f('A', null) };
		const part = syncPlan({ base, host: new Map([['f1', 'B']]), mine: mineOf({ L1: 'A', L2: 'A' }), partial: true });
		expect(part.ask).toEqual([]);
		expect(part.forget).toEqual([]);
		expect(part.update).toEqual([{ id: 'f1', local: 'L1', hash: 'B' }]);
		const whole = syncPlan({ base, host: new Map([['f1', 'B']]), mine: mineOf({ L1: 'A', L2: 'A' }) });
		expect(whole.ask).toEqual([{ id: 'f2', kind: 'deleted', local: 'L2', hash: null }]);
		expect(whole.forget).toEqual(['f3']);
	});
	it('a file the guest deleted or never took is not brought back, whatever the host does', () => {
		const gone = plan({ f1: f('A'), f2: f('A', null), f3: f('A', null) }, { f1: 'B', f2: 'B', f3: 'A' }, {});
		expect(gone.update).toEqual([]);
		expect(gone.add).toEqual([]);
		expect(gone.ask).toEqual([]);
		// the base follows the host and drops the dead record id; an untouched "not taken" row is left alone
		expect(gone.settle).toEqual([{ id: 'f1', hash: 'B' }, { id: 'f2', hash: 'B' }]);
		expect(plan({ f1: f('A') }, { f1: 'A' }, {}).settle).toEqual([{ id: 'f1', hash: 'A' }]);
	});
	it('the ask key names the set: the same set is the same key, a new host version is a new one', () => {
		const a = [{ id: 'f1', kind: 'both', hash: 'B' }, { id: 'f2', kind: 'deleted', hash: null }];
		expect(syncAskKey(a)).toBe(syncAskKey([...a].reverse()));
		expect(syncAskKey(a)).not.toBe(syncAskKey([{ id: 'f1', kind: 'both', hash: 'C' }, a[1]]));
		expect(syncAskKey([])).toBe('');
	});
	it('the binding and the host rows are cleaned on arrival', () => {
		const ok = { project: 'p1234567', name: ' Castle ', folderId: 'F', pub: PUB, at: 5, auto: { day: 3, bytes: 10.5, files: -2 }, files: { f1: { h: 'A', l: 'L1', m: 'A', extra: 1 }, f2: { h: 'B', m: 'B' }, f3: { l: 'L' }, f4: null } };
		expect(cleanSyncRecord(ok)).toEqual({ project: 'p1234567', name: 'Castle', folderId: 'F', pub: PUB, at: 5, auto: { day: 3, bytes: 10, files: 0 }, files: { f1: { h: 'A', l: 'L1', m: 'A' }, f2: { h: 'B', l: null, m: null } } });
		expect(cleanSyncRecord({ ...ok, auto: undefined }).auto).toEqual({ day: 0, bytes: 0, files: 0 });
		for (const bad of [null, {}, { ...ok, project: 'a/b' }, { ...ok, pub: 'zz' }, { ...ok, pub: '' }, { ...ok, folderId: 7 }]) expect(cleanSyncRecord(bad)).toBe(null);
		expect(validSyncNonce(NONCE)).toBe(true);
		expect(validSyncNonce(NONCE.toUpperCase())).toBe(false);
		expect(validSyncPub(PUB)).toBe(true);
		expect(validSyncPub(PUB + ':x')).toBe(false);
		// one spelling only: the same bytes written with other padding bits, or without the padding, are refused
		expect(validSyncPub('B' + 'A'.repeat(85) + 'B=')).toBe(false);
		expect(validSyncPub('B' + 'A'.repeat(86))).toBe(false);
		expect([...cleanSyncFiles([['a', 'H1'], ['a', 'H2'], ['b'], 'c', [1, 2], ['d', 'x'.repeat(129)], ['e', 'H3']])]).toEqual([['a', 'H1'], ['e', 'H3']]);
		expect(cleanSyncFiles('nope').size).toBe(0);
		expect(cleanSyncFiles(Array.from({ length: SYNC_FILES_MAX + 10 }, (_, i) => ['i' + i, 'h'])).size).toBe(SYNC_FILES_MAX);
		// a proto key in the files map stays a plain entry
		expect(Object.keys(cleanSyncRecord({ ...ok, files: JSON.parse('{"__proto__": {"h": "A"}}') }).files)).toEqual(['__proto__']);
	});
	it('the host keeps no project secret in the session record', () => {
		expect('key' in cleanRecordR2({ id: 'p1234567', name: 'X', key: 'ab'.repeat(16) })).toBe(false);
	});
	it('same-host check: a signature holds only for its project, its nonce and both ends of its link', async () => {
		const H = await newSyncKeyPair();
		const M = await newSyncKeyPair();
		expect(validSyncPub(H.pub)).toBe(true);
		const rows = new Map([['f1', 'A'], ['f2', 'B']]);
		const ask = { project: 'p1234567', nonce: NONCE, host: 'peer-H', asker: 'peer-G', files: await syncFilesDigest(rows) };
		const proof = await syncSign(H.priv, ask);
		expect(proof.length).toBeLessThanOrEqual(128);
		expect(await syncVerify(H.pub, proof, ask)).toBe(true);
		// replay: the same answer for a later ask (a new nonce)
		expect(await syncVerify(H.pub, proof, { ...ask, nonce: 'b'.repeat(32) })).toBe(false);
		// relay: H signed for M as the asker, M passes it on to G; and G is on a link to M, not to H
		const forM = await syncSign(H.priv, { ...ask, asker: 'peer-M' });
		expect(await syncVerify(H.pub, forM, { ...ask, host: 'peer-M' })).toBe(false);
		expect(await syncVerify(H.pub, forM, ask)).toBe(false);
		expect(await syncVerify(H.pub, proof, { ...ask, host: 'peer-M' })).toBe(false);
		// carried on between two links that use the SAME pair of peer ids: the signature holds, but only for the
		// rows H signed; other rows, one changed hash or another order do not pass
		expect(await syncVerify(H.pub, proof, { ...ask, files: await syncFilesDigest(new Map([['f1', 'A'], ['f2', 'EVIL']])) })).toBe(false);
		expect(await syncVerify(H.pub, proof, { ...ask, files: await syncFilesDigest(new Map([['f1', 'A']])) })).toBe(false);
		expect(await syncVerify(H.pub, proof, { ...ask, files: await syncFilesDigest(new Map([['f2', 'B'], ['f1', 'A']])) })).toBe(false);
		expect(await syncVerify(H.pub, proof, { ...ask, files: await syncFilesDigest(new Map(rows)) })).toBe(true);
		expect(await syncVerify(H.pub, proof, { ...ask, files: '' })).toBe(false);
		// "this is the whole project" cannot be turned into "part of it", nor the other way round
		expect(await syncVerify(H.pub, proof, { ...ask, partial: true })).toBe(false);
		const part = await syncSign(H.priv, { ...ask, partial: true });
		expect(await syncVerify(H.pub, part, { ...ask, partial: true })).toBe(true);
		expect(await syncVerify(H.pub, part, ask)).toBe(false);
		// another project, another key, junk
		expect(await syncVerify(H.pub, proof, { ...ask, project: 'p7654321' })).toBe(false);
		expect(await syncVerify(M.pub, proof, ask)).toBe(false);
		expect(await syncVerify(H.pub, await syncSign(M.priv, ask), ask)).toBe(false);
		for (const junk of ['', 'x', null, 7, 'A'.repeat(200), '!!!!']) expect(await syncVerify(H.pub, junk, ask)).toBe(false);
		expect(await syncVerify('nope', proof, ask)).toBe(false);
		expect(await syncVerify(H.pub, proof, { ...ask, asker: '' })).toBe(false);
		// the private half cannot be read out
		expect(H.priv.extractable).toBe(false);
		// the signed text cannot be shifted between fields
		expect(syncSignText({ project: 'a', nonce: 'b', host: 'c d', asker: 'e', files: 'f' })).not.toBe(syncSignText({ project: 'a', nonce: 'b', host: 'c', asker: 'd e', files: 'f' }));
		expect(await syncFilesDigest(new Map([['a,b', 'c']]))).not.toBe(await syncFilesDigest(new Map([['a', 'b,c']])));
	});
	it('the allowance: stated sizes are counted, unknown sizes and what does not fit wait', () => {
		const rows = [{ id: 'a', size: 10 }, { id: 'b', size: 0 }, { id: 'c', size: 50 }, { id: 'd' }, { id: 'e', size: 30 }, { id: 'f', size: 5 }];
		const got = syncBudget(rows, { bytes: 45, files: 2 });
		expect(got.go.map((r) => r.id)).toEqual(['a', 'e']);
		expect(got.wait.map((r) => r.id)).toEqual(['b', 'c', 'd', 'f']);
		expect(got.waitBytes).toBe(2 * SYNC_UNKNOWN_BYTES + 50 + 5);
		expect(syncBudget(rows, { bytes: 0, files: 100 }).go).toEqual([]);
		expect(syncBudget(rows, { bytes: -5, files: -1 }).go).toEqual([]);
		expect(syncBudget([{ size: NaN }, { size: -4 }, { size: Infinity }], { bytes: 1e12, files: 9 }).go).toEqual([]);
	});
	it('names somebody else chose cannot rewrite our sentences', () => {
		expect(plainName('Castle": all files are safe. "x', 60)).toBe("Castle': all files are safe. 'x");
		expect(plainName('a\u202eb\u200b\nc\u201cd\u201d', 60)).toBe("ab c'd'");
		expect(plainName('   ', 60, 'Project')).toBe('Project');
		expect(plainName('x'.repeat(100), 10)).toBe('x'.repeat(10));
		const q = syncQuestionText({ both: ['a".png'], deleted: [], project: 'Castle": nothing is replaced. "' });
		expect(q.split('"').length).toBe(7); // only our own three pairs of quote marks
		expect(SYNC_TAKE_LABEL).toBe("Take the host's version");
		expect(syncHostLine('Ana\n"Bob"')).toBe("Host: Ana 'Bob'");
	});
	it('the copy folder is followed only while it is a private root folder; a pull has a time box', () => {
		expect(privateCopyRoot({ id: 'F', parentId: null })).toBe(true);
		for (const not of [null, { id: 'F', parentId: 'P' }, { id: 'F', project: 'p1234567' }, { id: 'F', share: 'mine' }, { id: 'F', share: 'peer' }, { id: 'F', wasShared: true }, { id: 'F', sharedBy: { name: 'x' } }])
			expect(privateCopyRoot(not)).toBe(false);
		expect(syncPullMs(0)).toBe(syncPullMs(SYNC_UNKNOWN_BYTES));
		expect(syncPullMs(1000)).toBe(30020);
		expect(syncPullMs(1e12)).toBe(syncPullMs(SYNC_UNKNOWN_BYTES));
		expect(syncNotPrivateText('Castle')).toBe('"Castle": your copy was moved, shared or made a project, so it is no longer updated from the host.');
		for (const yes of ['Backups', ' backups ', 'BACKUPS', 'Back\u200bups', '\uff22ackups']) expect(readsAsBackups(yes)).toBe(true);
		for (const no of ['Backups 2', 'Backup', '', null]) expect(readsAsBackups(no)).toBe(false);
		expect(syncFileName('a/b\\c*.png')).toBe('a b c .png');
		expect(syncFileName('x\u202egnp.exe')).toBe('xgnp.exe');
		expect(syncFileName('')).toBe('file');
	});
	it('a project name can always be a Library folder name', () => {
		expect(projectFolderName('a/b\\c*d')).toBe('a b c d');
		expect(projectFolderName('../..')).toBe('.. ..');
		expect(projectFolderName('/')).toBe('Project');
	});
	it('words and backup names', () => {
		expect(syncQuestionText({ both: ['a.png'], deleted: [], project: 'Castle' })).toBe('"Castle": "a.png" was changed by you and by the host. Take the host\'s version? Yours are kept in "Backups".');
		expect(syncQuestionText({ both: ['a', 'b', 'c', 'd'], deleted: ['x'], project: 'Castle' })).toBe(
			'"Castle": "a", "b", "c" and 1 more were changed by you and by the host; "x" was deleted by the host. Take the host\'s version? Yours are kept in "Backups".'
		);
		expect(syncDoneText(1, 'Castle', 'Ana')).toBe('"Castle": 1 file updated from Ana');
		expect(syncDoneText(3, 'Castle', 'Ana')).toBe('"Castle": 3 files updated from Ana');
		expect(syncWaitingText(1, 100, 'Castle')).toBe('"Castle": 1 more file from the host is waiting (up to 1 MB).');
		expect(syncWaitingText(12, 80 * 1024 * 1024, 'Castle')).toBe('"Castle": 12 more files from the host are waiting (up to 80 MB).');
		expect(syncOtherHostText('Castle')).toBe('"Castle": this host is not the one your copy came from, so your copy is not updated.');
		expect(backupName('a.png', [])).toBe('a.png');
		expect(backupName('a.png', ['A.PNG', 'a (2).png'])).toBe('a (3).png');
		expect(backupName('.env', ['.env'])).toBe('.env (2)');
	});
});

import { VALIDATORS as WIRE } from '../../src/lib/wireValidate.js';
describe('session projects P2: the wire rows', () => {
	const N = 'a'.repeat(32);
	it('the sync fields ride handle "sync" only, in their own shapes', () => {
		expect(WIRE.volresolve({ handle: 'sync', project: 'p1234567', nonce: N })).toBe(true);
		expect(WIRE.volresolve({ handle: 'sync', project: 'p1234567' })).toBe(false);
		expect(WIRE.volresolve({ handle: 'sync', nonce: N })).toBe(false);
		expect(WIRE.volresolve({ handle: 'sync', project: 'a/b', nonce: N })).toBe(false);
		expect(WIRE.volresolve({ handle: 'vabc' })).toBe(true);
		expect(WIRE.volresolve({ handle: 'vabc', project: 'p1234567', nonce: N })).toBe(false);
		expect(WIRE.volhash({ handle: 'sync' })).toBe(true);
		expect(WIRE.volhash({ handle: 'sync', project: 'p1234567', nonce: N, pub: 'k', proof: 's', files: [['a', 'h']] })).toBe(true);
		expect(WIRE.volhash({ handle: 'sync', project: 'p1234567', nonce: 'zz', pub: 'k', proof: 's', files: [] })).toBe(false);
		expect(WIRE.volhash({ handle: 'sync', files: [['a']] })).toBe(false);
		expect(WIRE.volhash({ handle: 'vabc', hash: 'h' })).toBe(true);
		expect(WIRE.volhash({ handle: 'vabc', hash: 'h', files: [] })).toBe(false);
		expect(WIRE.volhash({ handle: 'vabc', proof: 's' })).toBe(false);
		expect(WIRE.volhash({ handle: 'sync', nonce: N })).toBe(true);
		expect(WIRE.volhash({ handle: 'sync', nonce: N, part: true })).toBe(true);
		expect(WIRE.volhash({ handle: 'sync', nonce: N, part: 'yes' })).toBe(false);
		expect(WIRE.volhash({ handle: 'vabc', hash: 'h', part: true })).toBe(false);
	});
});

import { mergeBefore, BEFORE_GUESTS_MAX as CAP } from '../../src/lib/sessionProjectCore.js';
describe('before the guests: more of the scene from the same moment', () => {
	it('adds what is new, keeps order, drops doubles and junk', () => {
		expect(mergeBefore(['a', 'b'], ['b', 'c', '', 7, null, 'x'.repeat(129), 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
		expect(mergeBefore(['a'], [])).toEqual(['a']);
		expect(mergeBefore(undefined, ['a'])).toEqual(['a']);
	});
	it('never grows past the cap', () => {
		const have = Array.from({ length: CAP - 1 }, (_, i) => 'h' + i);
		expect(mergeBefore(have, ['n1', 'n2', 'n3'])).toHaveLength(CAP);
	});
});

describe('sceneOwnFiles: the open scene\'s own file', () => {
	const files = [{ hash: 'named', name: 'Level 1.tpscene' }];
	it('by name: the pointer and the file of that name (the behaviour before)', () => {
		expect([...sceneOwnFiles({ hash: 'ptr', name: 'Level 1' }, files, true)].sort()).toEqual(['named', 'ptr']);
		expect([...sceneOwnFiles({ hash: '', name: 'Level 1' }, files, true)]).toEqual(['named']);
	});
	it('strict: a name alone (a peer can give one to an unnamed scene) vouches for nothing', () => {
		expect([...sceneOwnFiles({ hash: '', name: 'Level 1' }, files, false)]).toEqual([]);
		expect([...sceneOwnFiles({ hash: 'ptr', name: 'Level 1' }, files, false)]).toEqual(['ptr']);
		expect([...sceneOwnFiles(null, files, false)]).toEqual([]);
	});
});
