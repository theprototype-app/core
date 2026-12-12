// Built-in (core) modules, the FULL list (the modules manager, the export builder, enable-on-demand).
// App boot loads only `bootModules` (./boot.js); the game rule modules (./games.js) load with the scene
// that needs them (lib/gameModules.js). Every peer needs the same list: see MODULES.md.

import { bootModules } from './boot.js';
import { gameModules } from './games.js';

export const coreModules = [...bootModules, ...gameModules];
