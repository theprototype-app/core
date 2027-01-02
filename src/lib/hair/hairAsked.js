// Which object was just given a haircut on this screen, by a press or by the connected AI (hairActions.js): the first hair on a bare head
// is then answered like a change of cut (hairRuntime.js grow). Hair that comes with a scene, a copy or a peer's object is not in here.
const FOR_MS = 5000;
/** @type {Map<string, number>} */
const at = new Map();
/** @param {string} uuid */
export const askHair = (uuid) => void at.set(uuid, performance.now());
/** @param {string} uuid */
export const hairAsked = (uuid) => performance.now() - (at.get(uuid) ?? -Infinity) < FOR_MS;
/** it is on its way @param {string} uuid */
export const hairAnswered = (uuid) => void at.delete(uuid);
