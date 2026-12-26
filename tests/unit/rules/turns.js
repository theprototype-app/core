// @ts-nocheck: test fixtures read as plain data
// The rules about whole turns: what an AI does after its plan is taken back as one, a call that fails leaves nothing,
// a module that goes off and on keeps its nodes, and two people who click at once end up in the same game.
import { stage, frames, play, leave, state, saved, shown, node, pickOf, wire } from './play.js';
import { read, differences, enter, forget } from './world.js';
import { AI_ROWS, call, during, picture } from './edits.js';
import { set, doAct } from './playCheck.js';

const bad = (how, where) => (where.length ? { how, where } : null);
const sorted = (p) => { const { order, ...rest } = p; void order; return rest; };
const failed = (r) => !r || r.error || r.needsConfirm || r.cancelled;

/** rows that are no edit of this scene, or leave it (another scene, a file, the undo list itself) */
const AWAY = /^(scene\(|clear_scene|history|play\.|inspect|probe|screenshot|files|assets\.(search|list)|show|status|timeline\.play|control)/;
export const TURN_ROWS = Object.keys(AI_ROWS).filter((k) => !AWAY.test(k));

/** one row's calls, its own first ones too @returns {Promise<string[]>} what each answered */
async function row(W, S, name) {
	W.made = W.panel = undefined;
	const answers = [];
	for (const [t, a] of AI_ROWS[name](S, W)[2] ?? []) {
		const r = await call(W, t, a);
		answers.push(failed(r) ? t + ' said ' + JSON.stringify(r).slice(0, 120) : t);
		W.panel = r?.id ?? r?.panel?.id ?? W.panel;
		W.made = r?.created?.[0]?.uuid ?? r?.uuid ?? r?.object?.uuid ?? W.made;
	}
	const [t, a] = AI_ROWS[name](S, W);
	const r = await call(W, t, a);
	answers.push(failed(r) ? t + ' said ' + JSON.stringify(r).slice(0, 120) : t);
	return answers;
}
/** 6: a plan the person said OK to, some calls, then "undo that": the scene before the plan */
export async function turn(W, c) {
	const S = await stage(W, c.seed);
	const before = sorted(picture(W));
	const ok = await call(W, 'history', { action: 'plan', plan: { request: 'try things', add: ['things'], change: ['things'], delete: [], shots: 0 } });
	if (!ok?.ok) return { how: 'threw', where: ['the plan: ' + JSON.stringify(ok).slice(0, 300)] };
	const said = [];
	for (const name of c.rows) said.push(...(await row(W, S, name)));
	const changed = differences(before, sorted(picture(W))).length > 0;
	const back = await call(W, 'history', { action: 'undo' });
	await frames(W, 6);
	const where = differences(before, sorted(picture(W)));
	if (!changed && !where.length) return null;
	if (failed(back) && changed) return { how: 'undo refused', where: [JSON.stringify(back).slice(0, 260), ...where.slice(0, 2)], said };
	return where.length ? { how: 'after the turn was undone', where, said } : null;
}

const NONE = '00000000-0000-4000-8000-00000000dead';
/** ways to spoil the last part of a call, so that it fails after its first parts */
const SPOIL = [
	(a) => { const k = Object.keys(a).find((x) => Array.isArray(a[x]) && a[x].length && typeof a[x][0] === 'object' && !Array.isArray(a[x][0])); if (!k) return null; return { ...a, [k]: [...a[k], { ...a[k].at(-1), uuid: NONE, object: NONE, objects: [NONE], kind: 'nothing', op: 'nothing', action: 'nothing', type: 'nothing' }] }; },
	(a) => { const k = Object.keys(a).find((x) => Array.isArray(a[x]) && typeof a[x][0] === 'string' && /^[0-9a-f-]{36}$/.test(a[x][0])); return k ? { ...a, [k]: [...a[k], NONE] } : null; },
	(a) => (typeof a.text === 'string' && a.text.includes('=') ? { ...a, text: a.text + '\nzz = nothing_of_this_name\nzz.out -> yy.in' } : null),
	(a) => (typeof a.code === 'string' ? { ...a, code: a.code.replace(/return g;/, 'throw new Error("half");') } : null)
];
/** 6: a call that says it failed has changed nothing */
export async function half(W, name, k) {
	const S = await stage(W, 6);
	W.made = W.panel = undefined;
	for (const [t, a] of AI_ROWS[name](S, W)[2] ?? []) {
		const r = await call(W, t, a);
		if (failed(r)) return { skip: 'its first call failed' };
		W.panel = r.id ?? r.panel?.id ?? W.panel;
		W.made = r.created?.[0]?.uuid ?? r.uuid ?? r.object?.uuid ?? W.made;
	}
	const [t, a] = AI_ROWS[name](S, W);
	const args = SPOIL[k](a);
	if (!args) return { skip: 'nothing to spoil' };
	await frames(W, 4);
	forget(W);
	const before = sorted(picture(W));
	const r = await call(W, t, args);
	await frames(W, 6);
	if (!r?.error) return { skip: 'did not fail' };
	return bad('failed, yet changed: ' + JSON.stringify(r).slice(0, 160), differences(before, sorted(picture(W))));
}
export const SPOILS = SPOIL.length;

/** 7: a module that goes off and on again: its nodes and their settings stay, also through a save while it is off */
export async function moduleOff(W, mod, { reload = false } = {}) {
	const sdk = await import('../../../src/lib/moduleSDK.js');
	enter(W);
	const S = await stage(W, 8);
	sdk.setModuleEnabled(mod, true);
	await frames(W, 4);
	const list = mod.provides?.nodes ?? [];
	const ids = list.map((n) => {
		const data = {};
		for (const p of n.def?.controls ?? []) data[p.key] = p.kind === 'select' ? (p.options.at(-1)?.value ?? p.options.at(-1)) : p.kind === 'toggle' ? true : p.kind === 'range' || p.kind === 'number' ? p.max ?? 3 : 'x';
		const id = node(W, n.type, data);
		wire(W, 'scene', id, pickOf(W, S.wall));
		return id;
	});
	await frames(W, 6);
	const before = sorted(picture(W));
	const unknown = () => list.filter((n) => !W.catalog.findNodeSpec(n.type)).map((n) => n.type + ' is unknown');
	const steps = [], first = unknown(); // a node whose code is text has no palette row of its own
	sdk.setModuleEnabled(mod, false);
	await frames(W, 6);
	steps.push(['off', differences(before.file.graphs, sorted(picture(W)).file.graphs)]);
	if (reload) {
		const text = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
		await during(W, W.apply.applySession(JSON.parse(text), { backup: false, replicate: false, quiet: true }));
		await frames(W, 8);
		steps.push(['off, saved and loaded', differences(before.file.graphs, sorted(picture(W)).file.graphs)]);
	}
	sdk.setModuleEnabled(mod, true);
	await frames(W, 6);
	steps.push(['on again', differences(before, sorted(picture(W)))]);
	steps.push(['works again', unknown().filter((n) => !first.includes(n))]);
	const b = steps.find(([, w]) => w.length);
	return { nodes: ids.length, bad: b ? { how: b[0], where: b[1] } : null };
}

/** 5: both play, each clicks something at the same moment, each hears of the other's click after its own */
export async function order(W, c, B) {
	const S = await set(W, c);
	const text = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await stage(B, c.seed, { rig: false });
	await during(B, B.apply.applySession(JSON.parse(text), { backup: false, replicate: false, quiet: true }));
	await frames(B, 8);
	await play(W);
	await play(B);
	await frames(W, 4);
	const cross = async () => {
		const [a, b] = [W.out.splice(0), B.out.splice(0)];
		for (const m of a) B.receive(m);
		for (const m of b) W.receive(m);
		await frames(W, 1);
		await frames(B, 1);
	};
	await cross();
	for (const [i, a] of c.acts.entries()) {
		const other = c.acts[(i + 1) % c.acts.length];
		enter(W);
		await doAct(W, a, S);
		enter(B);
		await doAct(B, other, S);
		await cross();
		await frames(W, 6);
		await frames(B, 6);
		await cross();
	}
	for (let i = 0; i < 6; i++) { await frames(W, 12); await frames(B, 1); await cross(); }
	const [x, y] = [state(W), state(B)].map((v) => { for (const o of Object.values(v.scene.objects)) for (const k of ['pos', 'rot', 'scale', 'inside', 'look', 'light', 'file']) delete o[k]; delete v.scene.models; delete v.page; delete v.game.type; for (const k of Object.keys(v.nodes)) if (/^(hudtimer|random)/.test(k)) delete v.nodes[k]; return v; }); // a clock is read a frame apart; a load turns Random into its library form
	await leave(W, 'reset');
	await leave(B, 'reset');
	return bad('two people, other order', differences(x, y));
}
void read; void saved; void shown;
