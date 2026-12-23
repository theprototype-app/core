// On Break and Break, the runtime half (lazy: it ticks only while a scene has something breakable). Break acts on its
// trigger's stamp on every peer and the peer that decides does it; On Break is pulsed by that peer, replicated.

import { flowActs as flow } from '../flowRuntime';
import { brokenShare } from '../softbody/softLoad.js';

/** thing -> how much of it is out in this run (0..1) and where it was hit last, world @type {Map<string, {share: number, at: number[]}>} */
export const brokenOf = new Map();
/** how many are remembered before the ones of deleted nodes go */
let most = 64;
/** Break node -> the stamp it acted on @type {Map<string, number>} */
const acted = new Map();

/** @param {(uuid: string, how: string, at: number[] | null, radius: number) => void} ask */
export function tickBreakNodes(ask) {
	/** @type {any} */
	let ctx = null;
	brokenShare.clear();
	for (const node of flow.nodes()) {
		if (node.type === 'onbreak') {
			for (const [uuid, b] of brokenOf) if (flow.isOn(node, uuid) && b.share >= (brokenShare.get(node.id)?.share ?? 0)) brokenShare.set(node.id, b);
			continue;
		}
		if (node.type !== 'break') continue;
		ctx ??= flow.runtimeCtx();
		flow.seeActionNode(node, flow.syncedNow());
		const stamp = flow.triggerStampFor(node.id, ctx);
		if (stamp === null || acted.get(node.id) === stamp) continue;
		acted.set(node.id, stamp);
		if (flow.staleTrigger(node, stamp)) continue;
		const data = flow.inputsOf(node, ctx);
		const uuid = typeof data.target === 'string' && data.target && data.target !== '-None-' ? data.target : flow.charTargetOf(node, {});
		const at = Array.isArray(data.at) && data.at.length === 3 && data.at.every((/** @type {any} */ v) => Number.isFinite(v)) ? data.at : null;
		if (uuid) ask(uuid, String(data.how ?? 'all'), at, Number(data.radius));
	}
	if (acted.size > most) {
		const live = new Set(flow.nodes().map((/** @type {any} */ n) => n.id));
		for (const id of acted.keys()) if (!live.has(id)) acted.delete(id);
		most = Math.max(64, acted.size * 2);
	}
}

/**
 * Something broke, on the peer that decides.
 * @param {string} uuid @param {{share: number, at: number[]} | undefined} b @param {boolean} first its first hit in this run @param {boolean} all nothing of it stands
 */
export function fireBreak(uuid, b, first, all) {
	/** @type {any} */
	let ctx = null;
	for (const node of flow.nodes()) {
		if (node.type !== 'onbreak' || !flow.isOn(node, uuid)) continue;
		if (b) brokenShare.set(node.id, b);
		const when = flow.inputsOf(node, (ctx ??= flow.runtimeCtx())).when ?? 'first';
		if (when === 'every' || (when === 'gone' ? all : first)) flow.pulse(node, uuid);
	}
}
