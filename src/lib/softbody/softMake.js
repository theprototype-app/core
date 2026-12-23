// What `/create Cloth flag`, `/create Rope chain` and `/create Breakable vase` make.
import { clothGeometry, stampSoft } from './softPresets.js';
import { breakableGeometry, stampBreakable } from '../breaking/breakPresets.js';

/** @param {any} THREE @param {string} what 'Cloth' | 'Rope' | 'Breakable' @param {string} preset */
export const softGeometry = (THREE, what, preset) => (what === 'Cloth' ? clothGeometry(THREE, preset) : what === 'Breakable' ? breakableGeometry(THREE, preset) : new THREE.SphereGeometry(0.05, 12, 8));
/** @param {any} object @param {any} what @param {string} preset @param {any} THREE */
export const stampReady = (object, what, preset, THREE) => (what === 'Breakable' ? stampBreakable(object, preset, THREE) : stampSoft(object, what, preset, THREE));
