// A read that ran into the storage's time limit is asked again once the scene load is over (no imports: unit tested).

/** the waits after a settled load, in ms: one entry = one more try */
export const RETRY_WAITS = [250, 2000, 5000];

/**
 * @template T
 * @param {() => Promise<T>} read
 * @param {{wanted: () => boolean, settled: () => Promise<any>, onRetry?: (attempt: number) => void, waits?: number[]}} o
 *   `wanted` false = nobody waits for it any more: the timeout is reported as it is
 * @returns {Promise<T>}
 */
export async function retryBusyRead(read, { wanted, settled, onRetry, waits = RETRY_WAITS }) {
	for (let attempt = 0; ; attempt++) {
		try {
			return await read();
		} catch (/** @type {any} */ err) {
			// only a timeout: a broken or missing file fails the same way every time
			if (!err?.timedOut || attempt >= waits.length || !wanted()) throw err;
			onRetry?.(attempt + 1);
			await settled();
			await new Promise((done) => setTimeout(done, waits[attempt]));
			if (!wanted()) throw err;
		}
	}
}
