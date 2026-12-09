// 30b (vr-play): the game-feel leaves under ONE debug-hook name (`__stores.gameKit`), so
// this lane adds one entry to App.svelte's three tails instead of one per leaf. Nothing in
// the app imports this file; it exists for the suites.
export * as gameFeel from './gameFeel';
export * as gameSfx from './gameSfx';
export * as gameMusic from './gameMusic';
export * as gameMusicPresets from './gameMusicPresets';
export * as hapticPatterns from './hapticPatterns';
export * as vrGameInput from './vr/vrGameInput';
export * as effectsBurst from './effectsBurst';
export * as gameAnnounce from './gameAnnounce';
export * as vrGamePanel from './vr/vrGamePanel';
export * as vrHud from './vr/vrHud';
export * as vrHudLayout from './vr/vrHudLayout';
export * as vrHudPrefs from './vr/vrHudPrefs';
export * as gameFeelActions from './gameFeelActions'; // 30b (core-games): the Game Feel flow nodes
// 31 K3 (game-shell): the pause menu, the per-game settings, their wiring, the FPS counter
export * as gameShell from './gameShell';
export * as gameSettings from './gameSettings';
export * as gameShellWire from './gameShellWire';
export * as shellPanelDraw from './shellPanelDraw';
export * as fpsMeter from './fpsMeter';
export * as vrPerfStrip from './vr/vrPerfStrip';
export * as comfortVignette from './comfortVignette';
export * as clap from './clap'; // 31 (Stars Room S3): the clap runtime + its test hook
export * as clapGesture from './clapGesture'; // 31: the pure detector
export * as pointGrab from './pointGrab'; // 31 (Stars Room S2): the pointing switch
// 53 (A6): the player's Accessibility settings, the caption bus, the remappable bindings
export * as playerAccess from './playerAccess';
export * as playerAccessCore from './playerAccessCore';
export * as captions from './captions';
export * as playerBindings from './playerBindings';
// 102b-hud: shake / flash / hit pause, and the published values the Game Value node reads
export * as gameFeelFx from './gameFeelFx';
export * as gameValues from './gameValues';
