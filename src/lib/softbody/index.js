// The cloth and rope chunk (softProps.js loads it), and the door to the breaking one.
import { get } from 'svelte/store';
import { sceneRevision } from '../../stores/sceneStore';
import * as soft from './softRuntime.js';
import { breakNow, loadBreaking, tickBreaking } from './softLoad.js';
export * from './softRuntime.js';
export { clothOf, FABRICS, PIN_MODES } from './clothCore.js';
export { ropePull, driveSoft, settleSoftNodes, syncRopeLoads, tornShare, brokenShare, standing, breakNow, loadBreaking } from './softLoad.js';
export { setSoft } from './softSet.js';
export { softGeometry, stampReady as stampSoft } from './softMake.js';
export { ropeOf, ROPE_STYLES } from './ropeCore.js';
export { placeEnd, fastenTo, pickPins, pickingPins } from './softEdit.js';
export { applyClothTear, clothTearPayloads, askTear } from './tearRuntime.js';
export { SEAMS, TEAR_PRESETS } from './tearCore.js';

/** @param {any} root @param {any} camera @param {number} now ms */
export function tickSoft(root, camera, now) {
	soft.tickSoft(root, camera, now);
	tickBreaking(root, camera, now, get(sceneRevision));
}
/** something here moves by itself once the scene runs */
export const hasSoft = () => soft.hasSoft() || !!breakNow()?.hasBreakables();
/** @param {any} data a received `breakhit` @param {string} from the peer that sent it */
export const applyBreakHit = (data, from) => loadBreaking().then((b) => b.applyBreakHit(data, false, from));
