// On Tear and Tear Cloth, the runtime half (lazy: it ticks only while a scene has cloth). Tear Cloth acts on its
// trigger's stamp on every peer and the peer that decides does it; On Tear is pulsed by that peer, replicated.

import { flowActs as flow } from '../flowRuntime';
import { tornShare } from './softLoad.js';

/** cloth -> how much of it has come apart in this run, 0..1 @type {Map<string, number>} */
export const tornOf = new Map();
/** Tear Cloth node -> the stamp it acted on @type {Map<string, number>} */
const acted = new Map();

/** @param {(uuid: string, how: string, blade: string) => void} ask */
export function tickTearNodes(ask) {
	/** @type {any} */
	let ctx = null;
	tornShare.clear();
	for (const node of flow.nodes()) {
		if (node.type === 'ontear') {
			for (const [uuid, share] of tornOf) if (share && flow.isOn(node, uuid)) tornShare.set(node.id, Math.max(share, tornShare.get(node.id) ?? 0));
			continue;
		}
		if (node.type !== 'tearcloth') continue;
		ctx ??= flow.runtimeCtx();
		flow.seeActionNode(node, flow.syncedNow());
		const stamp = flow.triggerStampFor(node.id, ctx);
		if (stamp === null || acted.get(node.id) === stamp) continue;
		acted.set(node.id, stamp);
		if (flow.staleTrigger(node, stamp)) continue;
		const data = flow.inputsOf(node, ctx);
		const uuid = typeof data.target === 'string' && data.target && data.target !== '-None-' ? data.target : flow.charTargetOf(node, {});
		if (uuid) ask(uuid, String(data.how ?? 'seam'), typeof data.blade === 'string' ? data.blade : '');
	}
	if (acted.size > 64) for (const id of acted.keys()) if (!flow.nodes().some((/** @type {any} */ n) => n.id === id)) acted.delete(id);
}

/**
 * A cloth tore, on the peer that decides.
 * @param {string} uuid @param {number} share @param {boolean} first its first tear in this run @param {boolean} piece one came off
 */
export function fireClothTear(uuid, share, first, piece) {
	tornOf.set(uuid, share);
	/** @type {any} */
	let ctx = null;
	for (const node of flow.nodes()) {
		if (node.type !== 'ontear' || !flow.isOn(node, uuid)) continue;
		const when = flow.inputsOf(node, (ctx ??= flow.runtimeCtx())).when ?? 'first';
		if (when === 'every' || (when === 'piece' ? piece : first)) flow.pulse(node, uuid);
	}
}
