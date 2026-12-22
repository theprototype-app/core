// card-undo-wait: the seam between a question on the person's screen and the undo history. A tool call that waits for the
// person's answer waits through whileAsking, so the call holds no undo step meanwhile (history.js does the work and
// registers it here: the question modules stay free of the scene code history.js imports).
/** @type {(wait: () => Promise<any>, owner?: string) => Promise<any>} */
let around = (wait) => wait();
/** @param {(wait: () => Promise<any>, owner?: string) => Promise<any>} fn */
export const registerAskWait = (fn) => void (around = fn);
/** Wait for a person's answer inside a tool call. @template T @param {() => Promise<T>} wait
 * @param {string} [owner] who asked (confirmCore ownerOf): only the Assistant's own wait moves the Assistant's lane
 * @returns {Promise<T>} */
export const whileAsking = (wait, owner) => around(wait, owner);
