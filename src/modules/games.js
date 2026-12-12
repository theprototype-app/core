// The seven core game rule modules, in ONE lazy chunk. Nothing on the boot path imports this file:
// `lib/gameModules.js` loads it when a scene (or a peer) names one of them (2.0 TEMP-19).
// Each module is dormant outside its own scene, so the boot no longer pays for the others.

import { bootModules } from './boot.js';
import towers from './towers/module.js';
import escape from './escape/module.js';
import marble from './marble/module.js';
import minigolf from './minigolf/module.js';
import skyrun from './skyrun/module.js';
import targettoss from './targettoss/module.js';
import race from './race/module.js';

export const gameModules = [towers, escape, marble, minigolf, skyrun, targettoss, race];

// the FULL core list (modules manager, export, enable on demand); the boot registers only bootModules
export const coreModules = [...bootModules, ...gameModules];
