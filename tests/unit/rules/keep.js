// @ts-nocheck: test fixtures read as plain data
// EVERY KIND OF CONTENT x EVERY WAY TO KEEP IT. A scene with one more thing in it goes out one way, the page is emptied,
// and it comes back: is it the same? What a way changes in the plain stage already (`usual`) is taken off, so a cell names
// only what that thing loses.
import { stage, frames } from './play.js';
import { read, differences, enter, forget } from './world.js';
import { AI_ROWS, call, during, picture, aiEdit, actEdit } from './edits.js';
import { ACTS } from './acts.js';
import { TURN_ROWS } from './turns.js';

const L = (p) => import(/* @vite-ignore */ '../../../src/' + p);
const failed = (r) => !r || r.error || r.needsConfirm || r.cancelled;
const load = (W, p) => during(W, W.apply.applySession(p, { backup: false, replicate: false, quiet: true }));
const empty = async (W) => { W.cmd.clearSceneLocal(); W.hud.clearHudDocs(); W.store.clearGraphs(); W.sp.scenePhysicsRestore(null); W.joints.sceneJoints.set([]); await frames(W, 3); };
/** press the button that says yes on a question, for as long as `p` runs */
async function saysYes(W, p) {
	const { confirmDialog } = await L('lib/confirmDialog.js');
	const stop = confirmDialog?.subscribe?.((d) => d?.resolve && queueMicrotask(() => { d.resolve(true); confirmDialog.set(null); }));
	try { return await during(W, p); } finally { stop?.(); }
}

let count = 0;
export const WAYS = {
	async file(W) {
		const zip = await L('lib/sessionZip.js');
		const bytes = await during(W, zip.exportSessionZip(W.fmt.buildSessionPayload('Kept', { thumbnail: false }), { assets: true, packs: false, flow: true }));
		if (bytes.error) return bytes;
		await empty(W);
		const p = await during(W, zip.readSessionZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
		return p?.error ? p : load(W, p);
	},
	async scene(W) {
		const name = 'Kept ' + ++count;
		const s = await call(W, 'scene', { action: 'save', name });
		if (failed(s)) return s;
		const n = await call(W, 'scene', { action: 'new', unsaved: 'discard' });
		if (failed(n)) return n;
		await frames(W, 4);
		if (W.root().children.length) return { error: 'a new scene is not empty' };
		return call(W, 'scene', { action: 'open', name, unsaved: 'discard' });
	},
	async crash(W) {
		const a = await L('lib/autosave.js'), { idbGet } = await L('lib/idb.js');
		const r = await during(W, a.saveNow());
		if (r?.error) return r;
		const snapshot = await during(W, idbGet('latest'));
		if (!snapshot || snapshot.error) return { error: 'no crash copy was written ' + JSON.stringify(snapshot ?? null) };
		await empty(W);
		a.restoreAvailable.set({ snapshot, objects: snapshot.objects });
		const b = await during(W, a.restoreSnapshot());
		return b?.error ? b : true;
	},
	async checkpoint(W) {
		const c = await L('lib/checkpoints.js');
		const row = await during(W, c.saveCheckpoint({ name: 'Point', quiet: true }));
		if (!row || row.error) return row;
		await empty(W);
		const r = await during(W, c.restoreCheckpoint(row.id));
		return r === 'applied' ? true : { error: 'restore said ' + JSON.stringify(r) };
	},
	async project(W) {
		const p = await L('lib/projectFile.js');
		const s = await call(W, 'scene', { action: 'save', name: 'Kept ' + ++count });
		if (failed(s)) return s;
		const out = await during(W, p.exportProject({ versions: false }));
		if (!out?.bytes) return out;
		await empty(W);
		const r = await saysYes(W, p.openProject(out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength)));
		return r && !r.error ? true : { error: 'open said ' + JSON.stringify(r) };
	},
	async deleted(W) {
		const ids = W.root().children.map((o) => o.uuid);
		forget(W);
		W.act.deleteObjectsByUuid(ids);
		await frames(W, 4);
		if (W.root().children.length) return { error: 'not deleted: ' + W.root().children.length };
		for (let i = 0, n = read(W.history.undoStack).length; i < n; i++) { W.history.undo(); await frames(W, 4); }
		return true;
	}
};
/** things to keep: every AI edit and every panel edit the reach list drives */
export const THINGS = ['nothing', ...TURN_ROWS.map((k) => 'ai:' + k), ...Object.keys(ACTS).filter((k) => !/^(clearAll|hudCut|nodeCut|nodeRemove|flowRemove|jointCut|shaderOff)$/.test(k)).map((k) => 'act:' + k)];

/** the size settings a person sees in the panel: a mesh may keep them beside its shape */
const settings = (W) => { const out = {}; W.root().traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && !/^(fur|hair)-/.test(o.name)) out[o.uuid] = W.geomEdit.geometryParamsOf(o); }); return out; };
const sorted = (W) => { const { order, ...rest } = picture(W); void order; rest.shown.settings = JSON.parse(JSON.stringify(settings(W))); return rest; };
const signs = (where) => where.map((w) => w.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#').replace(/\/\d+(?=[/:])/g, '/n').replace(/: .*$/s, ''));
/** `differences` stops after a few: ask it part by part, so what is usual does not hide what is new */
const every = (a, b) => ['file', 'shown'].flatMap((side) => [...new Set([...Object.keys(a[side]), ...Object.keys(b[side])])].flatMap((k) => {
	const [x, y] = [a[side][k], b[side][k]], path = '/' + side + '/' + k;
	if (k !== 'objects' || !x || !y) return differences(x, y, path);
	return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((id) => differences(x[id], y[id], path + '/' + id));
}));
/** @returns {Promise<{ok?: boolean, error?: string, where: string[]}>} */
export async function keep(W, thing, way, usual = new Set()) {
	const S = await stage(W, 9);
	enter(W);
	for (const thing_ of [thing].flat()) if (thing_ !== 'nothing') {
		const thing = thing_;
		const id = thing.slice(thing.indexOf(':') + 1);
		const edit = thing.startsWith('ai:') ? aiEdit(W, AI_ROWS[id]) : actEdit(W, ACTS[id]);
		for (const when of ['pre', 'do']) {
			const r = await edit(S, when);
			if (when === 'do' && failed(r)) return { error: 'the edit: ' + JSON.stringify(r ?? null).slice(0, 160), where: [] };
			await frames(W, 5);
		}
	}
	const before = sorted(W);
	const r = await WAYS[way](W);
	await frames(W, 10);
	if (failed(r)) return { error: String(r?.error ?? JSON.stringify(r)).slice(0, 400), where: [] };
	const all = every(before, sorted(W));
	const names = signs(all);
	return { where: all.filter((_, i) => !usual.has(names[i])), names };
}
