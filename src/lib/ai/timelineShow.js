// Roadmap 107 part 2 T1 (lane 107b-timeline) — `show_timeline`: the timeline tools' half on the person's OWN
// screen (the connector's timeline {action: "open"}). A lazy chunk, loaded by personTools.js.
//
//   sequence   the Timeline opens on it (show {panel: "Timeline"}, then the editor's own pick — local)
//   object     the Animation panel on it (show {select}, then show {panel: "Animation"}: the panel follows the selection)
//   file       a .tpanim in the clip viewer (show {reveal} in the Explorer, then show {panel: "Preview"})
//   play       true = a PREVIEW of the sequence here only (the Timeline's own Play: no graph events, nothing sent);
//              when it has camera shots it looks through them, which is show's camera kind; false = stop it
//
// Everything goes through `show`, so show's rules hold unchanged: the first-use question, Always / This time /
// No per app, 6 calls a minute, a Back line for each change, never in Play, not while they type or drag, not
// while they record or film. Playing a sequence for EVERYONE stays the game's (autoplay, a Play Sequence node).

import { get } from 'svelte/store';
import { isLocked, objectsGroup } from '../../stores/sceneStore';
import { sequences } from '../sequences';
import { attempt, sequenceRef } from './timelineCore.js';

/** @param {any} r a show answer: stop here when it asked, refused or failed */
const stopped = (r) => !r || typeof r !== 'object' || r.error || r.needsConfirm || r.cancelled || r.pending;

/** the question line an agent repeats @param {any} r */
const repeat = (r) => (r?.needsConfirm ? { ...r, note: (r.note ? r.note + ' ' : '') + 'Call show_timeline again with the same arguments and this confirmId.' } : r);

/** @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read) */
export async function showTimeline(args, ctx = {}) {
	const a = args && typeof args === 'object' ? args : {};
	const by = String(ctx.by || 'The assistant');
	const { showTool, gateShowKind, busyCamera } = await import('./showTool.js');
	const picks = ['sequence', 'object', 'file'].filter((k) => a[k] !== undefined);
	if (picks.length !== 1) return { error: 'one of sequence (open the Timeline on it), object (the Animation panel on it) or file (a .tpanim in the clip viewer)' };
	if (get(isLocked)) return { error: 'the person is playing: panels and previews belong to Edit (ask them to press Esc first)', refused: true };
	const answer = (/** @type {any} */ x) => ({ confirmId: a.confirmId, ...(a.wait !== undefined ? { wait: a.wait } : {}), ...x });

	if (a.object !== undefined) {
		const group = /** @type {any} */ (get(objectsGroup));
		const o = group?.getObjectByProperty('uuid', String(a.object)) ?? group?.children.find((/** @type {any} */ c) => c.name === a.object);
		if (!o) return { error: 'no object "' + a.object + '"' };
		const sel = await showTool(answer({ action: 'select', uuids: [o.uuid] }), { by, owner: ctx.owner });
		if (stopped(sel)) return repeat(sel);
		const panel = await showTool({ action: 'panel', name: 'Animation', state: 'open' }, { by, owner: ctx.owner });
		if (stopped(panel)) return repeat(panel);
		return { shown: 'Animation', object: o.uuid, name: o.name, visible: panel.visible, note: 'the Animation panel shows its keys and clips; Back on the person\'s line undoes it' };
	}

	if (a.file !== undefined) {
		const { explorerItems } = await import('../explorer');
		const key = String(a.file).trim();
		const items = /** @type {any[]} */ (get(explorerItems)).filter((it) => it?.kind === 'anim');
		const bare = (/** @type {string} */ n) => n.replace(/\.tpanim$/i, '').toLowerCase();
		const item = items.find((it) => it.hash === key || it.id === key) ?? items.find((it) => it.name === key) ?? items.find((it) => bare(it.name) === bare(key.split('/').pop() ?? key));
		if (!item) return { error: 'no clip file "' + a.file + '" in the Library' };
		const rev = await showTool(answer({ action: 'reveal', id: item.id }), { by, owner: ctx.owner });
		if (stopped(rev)) return repeat(rev);
		const panel = await showTool({ action: 'panel', name: 'Preview', state: 'open' }, { by, owner: ctx.owner });
		if (stopped(panel)) return repeat(panel);
		return { shown: 'Preview', file: item.name, visible: panel.visible, note: 'the clip viewer plays it on its own skeleton; trim, loop and rename there write new files' };
	}

	const found = attempt(() => sequenceRef(get(sequences), a.sequence));
	if ('error' in found) return found;
	const seq = /** @type {any} */ (found);
	const P = await import('../sequencePlayer');
	if (a.play === false) {
		const was = P.stopSequence(seq.id, { restore: true });
		return { sequence: seq.id, name: seq.name, previewing: false, note: was ? 'the preview stopped and the clips went back to rest' : 'it was not previewing here' };
	}
	const panel = await showTool(answer({ action: 'panel', name: 'Timeline', state: 'open' }), { by, owner: ctx.owner });
	if (stopped(panel)) return repeat(panel);
	const { activeSequence } = await import('../sequences');
	activeSequence.set(seq.id);
	const out = /** @type {any} */ ({ shown: 'Timeline', sequence: seq.id, name: seq.name, visible: panel.visible });
	if (a.play !== true) return out;
	// show's rule for a preview, shots or not: never while the person records or films (it would move things in their take)
	const filming = await busyCamera();
	if (filming) return { ...out, error: filming, refused: true, busy: true };
	const from = Math.max(0, Math.min(seq.duration, Number(a.from) || 0));
	const shots = seq.tracks.some((/** @type {any} */ t) => t.kind === 'camera' && !t.muted && t.items.some((/** @type {any} */ i) => i.camera)) && get(P.previewShots);
	const start = async () => {
		P.playSequence(seq.id, { mode: 'preview', from });
		return { ...out, previewing: true, from, lookingThroughShots: shots, note: 'a preview here only (no events fire, nothing is sent); play: false stops it' };
	};
	if (!shots) return start();
	// the shots move the person's view: show's camera kind
	let r = await gateShowKind('camera', a, by, start, ctx.owner);
	if (r?.alreadyApplied) r = await gateShowKind('camera', { ...a, confirmId: undefined }, by, start, ctx.owner);
	return repeat(r);
}
