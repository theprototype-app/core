// 141.2 sweep: no path clears or replaces a scene whose backup was not written. #738 fixed the
// connect gate (stashAndJoin / dismissAndJoin, see sessionTooLarge.test.js); these rows cover the
// other "back up, then replace" callers the sweep found: a session load's "Backup before" stash,
// a checkpoint restore's "Before restoring" row, and the open-scene guard's "Save and open".
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { writable } from 'svelte/store';

const h = vi.hoisted(() => ({
	toasts: /** @type {string[]} */ ([]),
	/** @type {Map<string, any>} */ db: new Map(),
	/** @type {any} */ payload: null,
	/** @type {any[]} */ loads: [],
	choice: /** @type {string | null} */ ('save'),
	/** @type {any} */ published: null,
	/** @type {any} */ savedItem: null,
	dirty: true,
	loadAs: /** @type {'applied' | 'stopped' | 'proposed' | 'declined'} */ ('applied')
}));

vi.mock('../../src/stores/appStore', async () => {
	const { writable } = await import('svelte/store');
	return {
		showToast: (/** @type {string} */ t) => h.toasts.push(t),
		showInfoToast: (/** @type {string} */ _id, /** @type {string} */ t) => h.toasts.push(t),
		checkpointSaveOpen: writable(false),
		checkpointsOpen: writable(false),
		settingsOpen: writable(false),
		settingsSection: writable('')
	};
});
vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { objectsGroup: writable({ children: [{}, {}] }) };
});
vi.mock('../../src/lib/idb', () => ({
	idbGet: async (/** @type {string} */ k) => h.db.get(k),
	idbPut: async (/** @type {string} */ k, /** @type {any} */ v) => void h.db.set(k, v),
	idbDelete: async (/** @type {string} */ k) => void h.db.delete(k),
	idbKeys: async () => [...h.db.keys()]
}));
vi.mock('../../src/lib/safeStorage', () => ({ safeStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }));
vi.mock('../../src/lib/diagnostics', () => ({ log: () => {} }));
vi.mock('../../src/lib/autosave', async () => {
	const { writable } = await import('svelte/store');
	return { autosaveStatus: writable(null) };
});
vi.mock('../../src/lib/sessions', () => ({
	buildSessionPayload: (/** @type {string} */ name) => (h.payload ? { ...h.payload, id: 'cp-' + Math.random(), name } : null),
	requestLoadPayload: async (/** @type {any} */ p, /** @type {any} */ opts) => {
		h.loads.push({ p, opts });
		if (h.loadAs === 'applied') return true;
		if (h.loadAs === 'stopped' && opts?.outcome) opts.outcome.stopped = 'the backup could not be saved';
		if (h.loadAs === 'proposed' && opts?.outcome) opts.outcome.proposed = true;
		return false;
	}
}));
vi.mock('../../src/lib/levels', async () => {
	const { writable } = await import('svelte/store');
	return {
		keptPrivate: () => false,
		currentLevel: writable({ name: 'Castle', signature: 'sig' }),
		sceneSignature: (/** @type {any} */ p) => JSON.stringify(p?.objects ?? []),
		publishCurrentIfChanged: async () => h.published,
		saveSceneAsLevel: async () => h.savedItem,
		travelToLevel: async () => true,
		travelToScene: async () => true
	};
});
vi.mock('../../src/lib/gameSettings', () => ({ sceneFileName: () => 'Castle' }));
vi.mock('../../src/lib/sceneLoader', async () => {
	const { writable } = await import('svelte/store');
	return { loading: writable(null) };
});
vi.mock('../../src/lib/sceneIdentity', () => ({ recomputeSceneDirty: () => h.dirty }));
vi.mock('../../src/lib/confirmDialog', () => ({ showChoice: async () => h.choice }));
vi.mock('../../src/lib/sessionFormat.js', () => ({ sceneHasWork: () => true, addPicture: async () => {} }));
vi.mock('../../src/lib/sceneCapture.js', () => ({ holdsAnyWork: () => true }));
vi.mock('../../src/lib/explorer', () => ({ activeFolder: writable(null) }));
vi.mock('../../src/lib/peerScenes', () => ({ peerScenes: writable({}) }));

beforeEach(() => {
	h.toasts.length = 0;
	h.loads.length = 0;
	h.db.clear();
	h.payload = null;
	h.choice = 'save';
	h.published = null;
	h.savedItem = null;
	h.dirty = true;
	h.loadAs = 'applied';
});

describe('open-scene guard: "Save and open" whose save did not go through opens nothing (141.2)', () => {
	it('a save that returned null answers false (the caller replaces nothing) and says so', async () => {
		const { guardSceneReplace } = await import('../../src/lib/sceneOpenGuard.js');
		expect(await guardSceneReplace('Forest')).toBe(false);
		expect(h.toasts.join('\n')).toMatch(/could not be saved, so nothing was opened/);
	});
	it('a save that went through still opens', async () => {
		h.savedItem = { id: 'i1', name: 'Castle' };
		const { guardSceneReplace } = await import('../../src/lib/sceneOpenGuard.js');
		expect(await guardSceneReplace('Forest')).toBe(true);
	});
	it('a published version still opens, and "Open anyway" is the person’s own choice', async () => {
		const { guardSceneReplace } = await import('../../src/lib/sceneOpenGuard.js');
		h.published = { version: 2 };
		expect(await guardSceneReplace('Forest')).toBe(true);
		h.published = null;
		h.choice = 'open';
		expect(await guardSceneReplace('Forest')).toBe(true);
		h.choice = null;
		expect(await guardSceneReplace('Forest')).toBe(false);
	});
});

describe('checkpoint restore: a "Before restoring" row that was not written falls back to the load backup (141.2)', () => {
	/** @param {any} target */
	async function seed(target) {
		const cp = await import('../../src/lib/checkpoints.js');
		h.db.set(cp.KEY + 'old', target);
		h.db.set(cp.INDEX_KEY, [{ id: 'old', name: 'Morning', scene: 'Castle', count: 1, createdAt: 1, bytes: 10, sig: 'x' }]);
		await cp.checkpointsDebug.reload();
		return cp;
	}
	it('the scene over the checkpoint limit: the load is asked to write its own backup', async () => {
		const cp = await seed({ id: 'old', name: 'Castle', objects: [{ n: 1 }] });
		h.payload = { objects: [{ n: 2 }, { n: 3 }] };
		cp.checkpointsDebug.capBytes(1); // nothing fits: saveCheckpoint returns null
		try {
			expect(await cp.restoreCheckpoint('old')).toBe('applied');
		} finally {
			cp.checkpointsDebug.capBytes(null);
		}
		expect(h.loads).toHaveLength(1);
		expect(h.loads[0].opts.backup).toBe(true);
	});
	it('a written row keeps the load quiet (no second backup), as before', async () => {
		const cp = await seed({ id: 'old', name: 'Castle', objects: [{ n: 1 }] });
		h.payload = { objects: [{ n: 4 }] };
		expect(await cp.restoreCheckpoint('old')).toBe('applied');
		expect(h.loads).toHaveLength(1);
		expect(h.loads[0].opts.backup).toBe(false);
	});
});

describe('checkpoint restore: a restore the backup stopped says so, never "asked the room" (141.2)', () => {
	/** @param {any} target */
	async function seed(target) {
		const cp = await import('../../src/lib/checkpoints.js');
		h.db.set(cp.KEY + 'old', target);
		h.db.set(cp.INDEX_KEY, [{ id: 'old', name: 'Morning', scene: 'Castle', count: 1, createdAt: 1, bytes: 10, sig: 'x' }]);
		await cp.checkpointsDebug.reload();
		return cp;
	}
	it('a load stopped by its backup returns its own result', async () => {
		const cp = await seed({ id: 'old', name: 'Castle', objects: [{ n: 1 }] });
		h.payload = { objects: [{ n: 5 }] };
		h.loadAs = 'stopped';
		expect(await cp.restoreCheckpoint('old')).toEqual({ stopped: 'the backup could not be saved' });
		expect(h.toasts.join('\n')).not.toMatch(/Restored/);
	});
	it('"proposed" only when it really went to the room; a declined load is "cancelled"', async () => {
		const cp = await seed({ id: 'old', name: 'Castle', objects: [{ n: 1 }] });
		h.payload = { objects: [{ n: 6 }] };
		h.loadAs = 'proposed';
		expect(await cp.restoreCheckpoint('old')).toBe('proposed');
		h.loadAs = 'declined';
		expect(await cp.restoreCheckpoint('old')).toBe('cancelled');
	});
	it('the checkpoints panel shows the stop in its own words and stays open', () => {
		const ui = readFileSync(new URL('../../src/components/menu/checkpoints/CheckpointTimeline.svelte', import.meta.url), 'utf8');
		const fn = ui.slice(ui.indexOf('async function restore('), ui.indexOf('async function remove('));
		expect(fn).toMatch(/if \(result === 'applied' \|\| result === 'proposed'\) checkpointsOpen\.set\(false\);/);
		expect(fn).toMatch(/else if \(typeof result === 'object'\) stopped = 'Not restored: ' \+ result\.stopped \+ ', so your scene was left as it is\.';/);
		expect(ui).toMatch(/<p id="checkpoint-restore-stopped" class="cp-stopped text-xs" role="status">\{stopped\}<\/p>/);
	});
});

describe('session load: a "Backup before" stash that was not written stops before the clear (141.2)', () => {
	const src = readFileSync(new URL('../../src/lib/sessionApply.js', import.meta.url), 'utf8');
	const body = src.slice(src.indexOf('async function applySessionNow('), src.indexOf('beginStartView(job, payload.camera'));
	const helper = src.slice(src.indexOf('async function backupBeforeLoad('), src.indexOf('async function applySessionNow('));
	it('the backup result is kept and checked', () => {
		expect(helper).toMatch(/\bkept = await saveSession\('Backup before /);
		expect(helper).toMatch(/if \(kept\) return true;\s*job\.cancelled = true;\s*endLoad\(job\);[\s\S]*?return false;/);
		expect(body).toMatch(/if \(backup && !backedUp && !\(await backupBeforeLoad\(payload, job\)\)\) return;/);
	});
	it('the check sits before every way the scene is cleared', () => {
		const guard = body.indexOf('backupBeforeLoad(payload, job)');
		expect(guard).toBeGreaterThan(0);
		expect(guard).toBeLessThan(body.indexOf("sceneCommand('/clear all')"));
		expect(guard).toBeLessThan(body.indexOf('clearSceneLocal()'));
		expect(guard).toBeLessThan(body.indexOf('restoreSessionLibrary(payload)'));
	});
});

describe('requestLoadPayload: the backup comes before the module switch, so a stopped load changes nothing (141.2)', () => {
	const src = readFileSync(new URL('../../src/lib/sessionApply.js', import.meta.url), 'utf8');
	const load = src.slice(src.indexOf('export async function requestLoadPayload('), src.indexOf('/** Receiver side: Accept/Decline toast'));
	const accepted = src.slice(src.indexOf('async function applyAcceptedProposal('), src.indexOf('/** Proposer side: collect answers'));
	it('alone: backup, then (only if it was written) the module switch, then an apply that takes no second backup', () => {
		const backup = load.indexOf('backupBeforeLoad(payload, job)');
		expect(backup).toBeGreaterThan(0);
		expect(load.slice(backup, load.indexOf('moduleSwitch.run()'))).toMatch(/outcome\.stopped = BACKUP_NOT_SAVED;\s*return false;/);
		expect(backup).toBeLessThan(load.indexOf('moduleSwitch.run()'));
		expect(load).toMatch(/applySession\(payload, \{ \.\.\.applyOpts, \.\.\.more, backup: false, backedUp: applyOpts\.backup \?\? true, job \}\)/);
	});
	it('a proposal everyone accepted keeps the same order (the module switch waits for the backup)', () => {
		expect(load).not.toMatch(/proposal\.beforeApply\?\.\(\);\s*applySession/);
		const backup = accepted.indexOf('backupBeforeLoad(payload, job, true)');
		expect(backup).toBeGreaterThan(0);
		expect(backup).toBeLessThan(accepted.indexOf('proposal.beforeApply?.()'));
		expect(accepted).toMatch(/backup: false, backedUp: backup, job/);
		expect(src).toMatch(/void applyAcceptedProposal\(proposal\);/);
	});
	it('a proposal stopped by its backup raises the lasting notice with the scene download, and only tells the peers who accepted (sweep 3, 141.186)', () => {
		const stop = accepted.slice(accepted.indexOf('backupBeforeLoad(payload, job, true)'), accepted.indexOf('if (!isLive(job)) return;'));
		expect(src).toMatch(/import \{ showProposalStopped \} from '\.\/proposalStopped\.js';/);
		expect(stop).toMatch(/showProposalStopped\(name, \(\) => import\('\.\/fileHandler\.svelte'\)\.then\(\(f\) => f\.saveTpScene\(\)\)\)[\s\S]*?return;/);
		expect(stop).not.toMatch(/beforeApply|applySession\(/);
		// 141.186: the one send is the stop notice to every peer who accepted (no `to`: an older build drops it)
		expect(stop.match(/\.send\(/g)?.length).toBe(1);
		// #768 row 1: the stop names its proposal (pid); stopMessage builds the same sessionanswer, no `to`
		expect(stop).toMatch(/peer\.send\(stopMessage\(\{ pid: proposal\.pid, name, peers: \[\.\.\.proposal\.accepts\] \}\)\)/);
		expect(stop).not.toMatch(/\bto:/);
		expect(accepted.slice(accepted.indexOf('if (!isLive(job)) return;'))).not.toMatch(/\.send\(/);
		// quiet: the notice is the one message, no timed toast beside it
		const helper = src.slice(src.indexOf('async function backupBeforeLoad('), src.indexOf('async function applySessionNow('));
		expect(helper).toMatch(/if \(!quiet\) showToast\(/);
	});
	it('the outcome says it went to the room only when it did', () => {
		expect(load).toMatch(/peer\.send\(\{[\s\S]*?type: 'sessionproposal'[\s\S]*?if \(outcome\) outcome\.proposed = true;\s*return false;\s*\}\s*$/);
	});
});
