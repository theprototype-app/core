// @ts-check
// 67 S5 (R1): the hash a scene panel's trust is keyed on. Small on purpose: the boot store (scenePanels.js) and the
// spec core (agentPanelCore.js) both use it, and the boot must not carry the core. SHA-256 (the shader-code trust
// uses the same function): a short non-cryptographic hash could be matched by a forged script with a chosen tail.
import { sha256HexSync } from './inviteCore.js';

/** S5 (R1): the normalized layout + the script, hashed @param {{spec: any, script: string, [k: string]: any}} p */
export function scenePanelHash(p) {
	const spec = p?.spec;
	const script = String(p?.script ?? '');
	// a panel's spec object is replaced on every change, so (spec object, script) keys the answer: windows redraw often
	const memo = spec && typeof spec === 'object' ? seen.get(spec) : undefined;
	if (memo && memo.script === script) return memo.hash;
	const hash = 'sp' + sha256HexSync(JSON.stringify(spec ?? null) + '\u0000' + script);
	if (spec && typeof spec === 'object') seen.set(spec, { script, hash });
	return hash;
}
/** @type {WeakMap<object, {script: string, hash: string}>} */
const seen = new WeakMap();
