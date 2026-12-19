// @ts-nocheck — fixture rows; the module under test is typed
// Session projects P1: the project's rows by folder id, the "This project" scope, rename / move-out / path
// tricks / same-hash Library records, the first-join question, Connect's Work in and the guest's away state.
import { describe, it, expect } from 'vitest';
import {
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
	cleanVolumeProject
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
		expect(assetAnswerable({ projectOnly: true, inProject: true })).toBe(true);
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
