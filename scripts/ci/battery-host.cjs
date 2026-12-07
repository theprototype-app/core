// WHERE A BATTERY'S BROWSER MAY RUN. Linux under Windows (WSL) has no GPU for its own browser: it draws WebGL in
// software, and a battery there starts dozens of headless Chromes on the CPU. On such a host a browser suite runs
// only on a slot whose browser has a GPU (a remote or a pc slot of `e2e-slot`) and waits when they are busy. Its
// own slots are for suites battery.json marks `desk.no-browser`. BATTERY_REMOTE_ONLY=1 says the same of any other
// host; BATTERY_REMOTE_ONLY=0 lets one run use this host's own browser, on purpose.
const os = require('os');
const path = require('path');

/** @param {NodeJS.ProcessEnv} [env] @param {string} [release] the kernel's release string */
function remoteOnlyHost(env = process.env, release = os.release()) {
	if (env.BATTERY_REMOTE_ONLY === '0') return false;
	if (env.BATTERY_REMOTE_ONLY === '1') return true;
	return /microsoft/i.test(release);
}

/**
 * Is this process's browser on a GPU slot? e2e-slot sets E2E_SLOT_REMOTE or E2E_SLOT_PC; inside a whole-run pc slot
 * both are empty again (the far host books its own slot) and PW_PC_GPU is what is left.
 * @param {NodeJS.ProcessEnv} [env]
 */
function onGpuSlot(env = process.env) {
	return !!(env.E2E_SLOT_REMOTE || env.E2E_SLOT_PC || env.PW_PC_GPU);
}

/**
 * The slot prefix of a browser worker on a remote-only host: `--remote-only` after `e2e-slot`, so it queues for a
 * GPU slot. A prefix that asks for this host's own slots, or books nothing, cannot be one. A wrapper that is not
 * e2e-slot passes as it is: its worker refuses to start off a GPU slot.
 * @param {string} prefix
 */
function remoteOnlyPrefix(prefix) {
	const t = prefix.split(/\s+/).filter(Boolean);
	const why =
		'this host runs browser suites on remote or pc slots only (BATTERY_REMOTE_ONLY=0 to override)';
	if (!t.length) throw new Error(`--slot '' books no slot: ${why}`);
	const at = t.findIndex((x) => path.basename(x) === 'e2e-slot');
	if (at < 0) return t.join(' ');
	const end = t.indexOf('--', at);
	const flags = t.slice(at + 1, end < 0 ? t.length : end);
	const own = flags.find((x) => x === '--local' || x === '--exclusive');
	if (own) throw new Error(`the slot command asks for ${own}: ${why}`);
	if (!flags.includes('--remote-only')) t.splice(at + 1, 0, '--remote-only');
	return t.join(' ');
}

/** the line a refused run prints; rc 97, as a paused GPU */
const REFUSED =
	'FAIL LOCAL-SLOT-REFUSED: this host has no GPU for its own browser; book a remote or pc slot (e2e-slot --remote-only), or BATTERY_REMOTE_ONLY=0';

module.exports = { remoteOnlyHost, onGpuSlot, remoteOnlyPrefix, REFUSED };
