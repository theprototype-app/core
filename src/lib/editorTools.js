// play-boot-room: the editor boots its viewport tools here (App.svelte), so they stay on the editor's boot path exactly as
// when Scene.svelte imported them; /play never imports this file. Each module adopts itself into editorToolsHold.js.
import './snapEngine';
import './terrainSculpt';
import './scatterEdit';
// the leaves the tools import, re-exported so a lazy load of one of them (debugHooks, scatterSources) goes through this
// file: then every lazy trigger fetches the whole cycle and the five modules stay ONE chunk group (scripts/boot-chunk-groups.cjs)
export * as terrainPaint from './terrainPaint';
export * as scatterEditCore from './scatterEditCore';
