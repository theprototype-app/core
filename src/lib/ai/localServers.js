// "Find local servers": asks the default ports of the common self-hosted model servers whether one is
// running on THIS computer. Runs only when the person presses the button; sends no key and no cookie.
// A leaf besides the presets, so the unit tests drive it with a fake fetch.
import { presetFor } from './providers.js';

/** the servers asked, in this order; each has a preset of the same key in providers.js */
export const LOCAL_SERVERS = Object.freeze(['ollama', 'lmstudio', 'llamacpp', 'vllm']);

/** a server on this computer answers at once; this is only for a wedged one */
export const FIND_TIMEOUT_MS = 3000;

/**
 * @typedef {Object} FoundServer
 * @property {string} preset
 * @property {string} label
 * @property {string} baseUrl
 * @property {'ok'|'key'|'blocked'} state ok = lists models; key = wants an API key;
 *   blocked = something answers but does not let this site read it (CORS)
 * @property {string[]} models
 */

/**
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number}} [opts]
 * @returns {Promise<FoundServer[]>}
 */
export async function findLocalServers(opts = {}) {
	const fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
	const timeoutMs = opts.timeoutMs ?? FIND_TIMEOUT_MS;
	const init = () => ({ credentials: /** @type {const} */ ('omit'), cache: /** @type {const} */ ('no-store'), signal: AbortSignal.timeout(timeoutMs) });
	const found = await Promise.all(
		LOCAL_SERVERS.map(async (preset) => {
			const { label, baseUrl } = presetFor(preset);
			const entry = { preset, label, baseUrl };
			try {
				const res = await fetchImpl(baseUrl + '/models', { ...init(), redirect: 'error' });
				if (res.status === 401 || res.status === 403) return { ...entry, state: /** @type {const} */ ('key'), models: [] };
				if (!res.ok) return null;
				const body = await res.json();
				if (!Array.isArray(body?.data)) return null; // another program on that port
				const models = body.data.map((/** @type {any} */ m) => String(m?.id || '')).filter(Boolean);
				return { ...entry, state: /** @type {const} */ ('ok'), models: models.slice(0, 500) };
			} catch {
				// unreadable: either nothing listens, or it does and refuses this site
				try {
					await fetchImpl(baseUrl, { ...init(), mode: 'no-cors' });
					return { ...entry, state: /** @type {const} */ ('blocked'), models: [] };
				} catch {
					return null;
				}
			}
		})
	);
	return /** @type {FoundServer[]} */ (found.filter(Boolean));
}
