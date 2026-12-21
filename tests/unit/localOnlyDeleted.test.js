// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { withoutLocalOnlyDeleted, keepLocalOnlyDeleted, mergeManifests, outboundManifest, setProjectScenesProbe, projectScopedScenes } from '../../src/lib/projectManifest.js';
import { setShareScope } from '../../src/lib/shareScope.js';

// fix-live (plans review #6): a never-shared file's deletion row never leaves this machine
const priv = { hash: 'h-private', id: 'r1', name: 'diary.png', kind: 'image', at: 100, localOnly: true, folderId: 'f1', path: ['Secret'], thumb: 'data:x' };
const pub = { hash: 'h-shared', id: 'r2', name: 'tree.glb', kind: 'model', at: 200 };

describe('localOnly deletion rows', () => {
	it('are withheld from what is sent', () => {
		expect(withoutLocalOnlyDeleted({ changedAt: 1, deleted: [priv, pub] }).deleted).toEqual([pub]);
		expect('deleted' in withoutLocalOnlyDeleted({ changedAt: 1, deleted: [priv] })).toBe(false);
		const doc = { changedAt: 1, deleted: [pub] };
		expect(withoutLocalOnlyDeleted(doc)).toBe(doc); // nothing private: untouched
	});
	it('outboundManifest (the one send boundary) carries no private row, name, path or thumbnail', () => {
		const out = outboundManifest({ changedAt: 5, scenes: {}, assets: [], deleted: [priv, pub] });
		const wire = JSON.stringify(out);
		expect(wire).not.toContain('diary.png');
		expect(wire).not.toContain('Secret');
		expect(wire).not.toContain('h-private');
		expect(wire).toContain('tree.glb');
	});
	it('survive a NEWER peer document, which can never carry them (the bin is not stranded)', () => {
		const theirs = { hash: 'h-theirs', id: 'r3', name: 'rock.glb', kind: 'model', at: 300 };
		const { doc } = mergeManifests(
			{ changedAt: 10, scenes: {}, assets: [], deleted: [priv, pub] },
			{ changedAt: 20, scenes: {}, assets: [], deleted: [pub, theirs] }
		);
		expect(doc.deleted?.map((r) => r.hash)).toEqual(['h-private', 'h-shared', 'h-theirs']);
	});
	it('a SHARED row the newer side dropped stays dropped (latest-wins is unchanged for shared rows)', () => {
		const { doc } = mergeManifests(
			{ changedAt: 10, scenes: {}, assets: [], deleted: [pub] },
			{ changedAt: 20, scenes: {}, assets: [], deleted: [] }
		);
		expect(doc.deleted ?? []).toEqual([]);
	});
	it('keepLocalOnlyDeleted lets the winning side keep a key it already has', () => {
		const shared = { ...priv, localOnly: undefined, at: 150 };
		expect(keepLocalOnlyDeleted([shared], [priv]).map((r) => r.at)).toEqual([150]);
	});
});

describe('the send boundary under "This project"', () => {
	const doc = {
		name: 'Mine',
		changedAt: 9,
		assets: ['a2', 'tex-in', 'tex-out', 'd2'],
		scenes: {
			Arena: { history: ['a1', 'a2'], pinned: [] },
			Lobby: { history: ['l1'], pinned: [] },
			Diary: { history: ['d1', 'd2'], pinned: [] },
			Taxes: { history: ['t1'], pinned: [] }
		},
		renames: { Old: { to: 'Arena', at: 3 }, Notes: { to: 'Diary', at: 4 } },
		deleted: [
			{ hash: 'x1', name: 'old-plan.txt', kind: 'file', at: 1, folderId: 'f-out' },
			{ hash: 'x2', name: 'old-wall.png', kind: 'image', at: 2, folderId: 'f-in' },
			{ hash: 'x3', name: 'root-note.txt', kind: 'file', at: 3 }
		]
	};
	const send = () => outboundManifest(/** @type {any} */ (doc));
	const scope = (/** @type {any} */ extra) => ({ names: new Set(), hashes: new Set(), files: new Set(['a2', 'tex-in']), inFolder: (/** @type {any} */ f) => f === 'f-in', ...extra });
	it('a host names only the session project\'s scenes, files and deleted rows, and the open scene; renames follow', () => {
		setShareScope('thisProject');
		// Arena by its file name, Lobby by its current version, Diary / Taxes are elsewhere on the device
		setProjectScenesProbe(() => scope({ names: new Set(['Arena']), hashes: new Set(['l1']) }));
		try {
			const out = send();
			expect(Object.keys(out.scenes).sort()).toEqual(['Arena', 'Lobby']);
			expect(JSON.stringify(out)).not.toMatch(/Diary|Taxes|d1|d2|t1|Notes|tex-out|old-plan|root-note/);
			expect(out.renames).toEqual({ Old: { to: 'Arena', at: 3 } });
			expect(out.assets).toEqual(['a2', 'tex-in']);
			expect(out.deleted?.map((/** @type {any} */ r) => r.name)).toEqual(['old-wall.png']);
			// the scene everyone stands in is named even when its file is not a project record
			setProjectScenesProbe(() => scope({ open: 'Diary' }));
			expect(Object.keys(send().scenes)).toEqual(['Diary']);
		} finally {
			setProjectScenesProbe(null);
			setShareScope('scene');
		}
	});
	it('fails closed: the scope is on but its facts are not there yet (the module still loading), or cannot be read', () => {
		setShareScope('thisProject');
		try {
			for (const probe of [null, () => null, () => { throw new Error('no store'); }]) {
				setProjectScenesProbe(/** @type {any} */ (probe));
				const out = send();
				expect(out.scenes).toEqual({});
				expect(out.assets).toEqual([]);
				expect(out.deleted).toBeUndefined();
				expect(out.renames).toBeUndefined();
			}
		} finally {
			setProjectScenesProbe(null);
			setShareScope('scene');
		}
	});
	it('every other scope publishes the document whole, as before (the probe is not asked)', () => {
		let asked = 0;
		setProjectScenesProbe(() => (asked++, scope({})));
		try {
			for (const s of ['scene', 'project', 'library']) {
				setShareScope(/** @type {any} */ (s));
				const out = send();
				expect(Object.keys(out.scenes).length).toBe(4);
				expect(out.assets.length).toBe(4);
				expect(out.deleted?.length).toBe(3);
			}
			expect(asked).toBe(0);
		} finally {
			setProjectScenesProbe(null);
			setShareScope('scene');
		}
	});
	it('an older version of a project scene alone does not name another scene', () => {
		const scenes = { Fork: { history: ['l1', 'f2'], pinned: [] } };
		expect(projectScopedScenes(scenes, { names: new Set(), hashes: new Set(['l1']) })).toEqual({});
	});
});
