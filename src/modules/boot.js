// Core modules registered at boot. The game rule modules are NOT here: they load with their scene
// (lib/gameModules.js ensureGameModules, 2.0 TEMP-19).

import hello from './hello/module.js';
import button from './button/module.js';
import pong from './pong/module.js';
import vrsleeve from './vrsleeve/module.js';

export const bootModules = [hello, button, pong, vrsleeve];
