// The hairs in the way, counted off the main thread (hairCounter.js). Out first: { up }. In: { id, head } a head comes, { id } it goes, { id, letter, data } count, or with `light` its lights alone: both arrays come back.
import { counterOf } from './hairCounter.js';

/** @type {Map<number, ReturnType<typeof counterOf>>} */
const heads = new Map();
self.onmessage = (/** @type {MessageEvent} */ e) => {
	const { id, head, letter, data, light } = e.data;
	try {
		if (head) return void heads.set(id, counterOf(head));
		if (!letter) return void heads.delete(id);
		const good = heads.get(id)?.[light ? 'light' : 'count'](letter, data) ?? false;
		self.postMessage({ id, good, letter, data, light }, { transfer: [letter.buffer, data.buffer] });
	} catch (error) {
		self.postMessage({ error: String(/** @type {any} */ (error)?.message ?? error).slice(0, 300) });
	}
};
self.postMessage({ up: true });
