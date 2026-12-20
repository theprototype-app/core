// @ts-check
// 67 S5 (R1): the hash a scene panel's trust is keyed on. A LEAF (imports nothing): the boot store
// (scenePanels.js) and the spec core (agentPanelCore.js) both use it, and the boot must not carry the core.

/** S5 (R1): the hash trust is keyed on: the normalized layout + the script (cyrb53, sync) @param {{spec: any, script: string, [k: string]: any}} p */
export function scenePanelHash(p) {
	const str = JSON.stringify(p?.spec ?? null) + '\u0000' + String(p?.script ?? '');
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < str.length; i++) {
		const ch = str.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return 'sp' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
