// The ids of the core game modules that load with their scene instead of at boot (2.0 TEMP-19).
// Pure data so the boot path can name them without importing their code; a unit test keeps this
// list equal to games.js.
export const GAME_MODULE_IDS = ['towers', 'escape', 'marble', 'minigolf', 'skyrun', 'targettoss', 'race'];
