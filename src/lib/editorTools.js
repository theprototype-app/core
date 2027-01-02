// play-boot-room: the editor boots its viewport tools here (App.svelte), so they stay on the editor's boot path exactly as
// when Scene.svelte imported them; /play never imports this file. Each module adopts itself into editorToolsHold.js.
import './snapEngine';
import './terrainSculpt';
import './scatterEdit';
