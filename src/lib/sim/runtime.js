// 36-sim: the ONE per-frame entry for the simulation visuals — jiggle, splashes, fluid
// tanks. Scene's useTask calls `tickSim` (a single line there, the merge-hot-spot rule).
// Everything here is LOCAL per peer; what is shared is the inputs (poses, node data,
// userData), never the results.
import { filmMs } from '../filmClock.js';
import { tickJiggle } from './jiggleRuntime.js';
import { tickSplashes } from './splashWatch.js';
import { ensureWaterRoot, beginWaterFrame } from './waterQuery.js';
import { tickFluid, simHeld } from './fluidRuntime.js';
import { tickFluidEmitters } from './fluidEmitterRuntime.js';
import { tickFlowPaths } from './flowPaths.js';
import { tickAirLazy } from '../air/airGate.js';
import { tickSoftBodies } from '../softbody/softProps.js'; // cloth and ropes (the rest is lazy)
import { tickWorldSounds } from '../worldSound/door.js'; // steps and hits (the rest is lazy)
import { simulating, remoteSimulating } from '../physics';
import { get } from 'svelte/store';
import { tickPours } from '../water/pourDrops.js';
// 36 S5: a scene load puts its primitives on screen before the fluid sims start (a leaf store)
import { heavyWorkDeferred } from '../sceneLoader';

/**
 * @param {any} root the scene objects group
 * @param {any} camera the render camera
 * @param {any} renderer
 * @param {number} now ms
 */
export function tickSim(root, camera, renderer, now) {
	tickJiggle(root, filmMs(now));
	ensureWaterRoot(root);
	beginWaterFrame();
	tickSplashes(root, now);
	if (!heavyWorkDeferred()) {
		tickFluid(root, camera, renderer, now);
		tickPours(root, camera, renderer, now, simHeld()); // 36-fb-water F16/F17 (+ S9 pause): pour emitters + tank spills
		tickFluidEmitters(root, camera, renderer, now); // 36-fb F23
		tickFlowPaths(root, now, camera); // 36-fb F24
		tickAirLazy(root, camera); // mist banks and light beams
		tickSoftBodies(root, camera, now);
		tickWorldSounds(root, camera, now, get(simulating) || !!get(remoteSimulating));
	}
}
