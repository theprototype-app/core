// The Inspector's Deform, Cloth, Breakable and Surface sections, one lazy file: a selected mesh asks for them at the same moment. The scene's own
// step and hit sounds (Configure Scene, Play) ride along: they share most of it.
export { default as DeformSection } from './DeformSection.svelte';
export { default as SoftSection } from './SoftSection.svelte';
export { default as BreakSection } from './BreakSection.svelte';
export { default as SurfaceSection } from './SurfaceSection.svelte';
export { default as SceneSoundsSection } from './SceneSoundsSection.svelte';
