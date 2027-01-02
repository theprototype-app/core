<script>
	// Configure Scene, Play: which version of its sound each surface plays in this scene, and who is heard walking
	// (`play.soundSet` of the scene's settings: shared, one undo step a change). Lazy, shown while the switch above it is on.
	// A section of its own inside Play, closed at first: about 30 controls that cost a keyboard user one Tab stop until opened.
	import Section from '../../ui/Section.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import InsToggle from './InsToggle.svelte';
	import { scenePlay, setScenePhysics } from '$lib/scenePhysics';
	import { BEST, SOUNDING, cleanSoundSet, versionsOf } from '$lib/worldSound/surfaces.js';

	const set = $derived($scenePlay.soundSet ?? {});
	const word = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1);
	const items = (/** @type {string} */ surface) => [{ value: '', name: 'Best (' + BEST[surface] + ')' }, ...versionsOf(surface).map((value) => ({ value, name: word(value) }))];
	const write = (/** @type {any} */ patch) => setScenePhysics({ play: { soundSet: cleanSoundSet({ ...set, ...patch }) } });
	const WHO = [
		{ key: 'self', label: 'Your own steps' },
		{ key: 'players', label: 'Steps of other players' },
		{ key: 'creatures', label: 'Steps of characters and animals' }
	];
	const hear = (/** @type {string} */ key, /** @type {boolean} */ on) => write({ quiet: on ? (set.quiet ?? []).filter((/** @type {string} */ k) => k !== key) : [...(set.quiet ?? []), key] });
	const play = (/** @type {string} */ surface, /** @type {'walk' | 'hit'} */ kind) => void import('$lib/worldSound/runtime.js').then((m) => m.previewSurface(surface, kind));
</script>

<Section variant="panel" label="Step and hit sounds" closed>
	<div id="scene-sounds" class="flex flex-col gap-1">
		{#each WHO as { key, label } (key)}
			<InsToggle id="scene-steps-{key}" checked={!set.quiet?.includes(key)} onchange={(/** @type {any} */ e) => hear(key, e.currentTarget.checked)}>{label}</InsToggle>
		{/each}
		{#each SOUNDING as surface (surface)}
			<div class="ui-row items-center gap-1">
				<span class="w-11 shrink-0 text-xs text-text-muted">{word(surface)}</span>
				{#if versionsOf(surface).length > 1}<ThemedSelect id="scene-sound-{surface}" items={items(surface)} value={set.versions?.[surface] ?? ''} onchange={(/** @type {string} */ v) => write({ versions: { ...set.versions, [surface]: v } })} />{/if}
				<button id="scene-try-steps-{surface}" class="ui-chip" aria-label="Try steps on {surface}" onclick={() => play(surface, 'walk')}>Steps</button>
				<button id="scene-try-hit-{surface}" class="ui-chip" aria-label="Try a hit on {surface}" onclick={() => play(surface, 'hit')}>Hit</button>
			</div>
		{/each}
	</div>
</Section>
