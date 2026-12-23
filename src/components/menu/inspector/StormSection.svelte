<script>
	// Configure Scene > Storm: lightning and thunder for everyone in the scene (environment.storm: saved, sent, undone
	// like the sky). Presets first, then the numbers. Lazy: Inspector imports it when the section renders.
	import PropRow from '../../ui/PropRow.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import UiButton from '../../ui/Button.svelte';
	import { get } from 'svelte/store';
	import { environment, setSceneStorm, withStorm } from '$lib/environmentEdit.js';
	import { stormOf } from '$lib/storm/stormState.js';
	import { STORM_PRESETS } from '$lib/storm/stormPresets.js';
	import { reducedFlash } from '$lib/motion';
	import { globalCamera } from '../../../stores/sceneStore';

	const PRESETS = [
		{ value: 'off', label: 'Off', title: 'No storm' },
		{ value: 'distant', label: 'Distant', title: 'Far lightning, thunder you barely hear' },
		{ value: 'rolling', label: 'Rolling', title: 'A storm passing by' },
		{ value: 'violent', label: 'Violent', title: 'Close strikes, loud and often' }
	];
	const storm = $derived(stormOf($environment.storm));
	const preset = $derived(storm ? (Object.keys(STORM_PRESETS).find((k) => JSON.stringify(STORM_PRESETS[k]) === JSON.stringify({ ...storm, seed: STORM_PRESETS[k].seed })) ?? '') : 'off');

	/** @param {string} name */
	const pick = (name) => setSceneStorm(name === 'off' ? null : { ...STORM_PRESETS[name], ...(storm ? { seed: storm.seed } : {}) });
	/** @param {string} key */
	const set = (key) => (/** @type {number} */ v) => setSceneStorm({ ...storm, [key]: v });

	/** one strike in front of this camera, with its thunder; only on this device */
	async function test() {
		const m = await withStorm();
		const e = get(globalCamera)?.matrixWorld?.elements;
		if (!m || !e) return;
		const len = Math.hypot(e[8], e[10]) || 1;
		const far = Math.max(150, storm?.near ?? 400);
		m.strike({ position: [e[12] - (e[8] / len) * far, 0, e[14] - (e[10] / len) * far], seed: Math.floor(Math.random() * 1e9), storm, test: true });
	}
</script>

<PropRow label="Storm" valueBox={false} id="scene-storm-row">
	{#snippet control()}
		<Segmented id="scene-storm" label="Storm" full options={PRESETS} value={preset} onchange={pick} />
	{/snippet}
</PropRow>
{#if storm}
	<!-- not down to 0: that is what Off is for, and the rows would vanish under the pointer -->
	<SliderRow id="storm-intensity" label="Brightness" min={0.05} max={1} step={0.05} value={storm.intensity} onchange={set('intensity')} />
	<SliderRow id="storm-rate" label="Strikes a minute" min={0.5} max={20} step={0.5} decimals={1} value={storm.rate} onchange={set('rate')} />
	<SliderRow id="storm-near" label="Nearest (m)" min={20} max={5000} step={10} decimals={0} value={storm.near} onchange={set('near')} />
	<SliderRow id="storm-far" label="Farthest (m)" min={20} max={5000} step={10} decimals={0} value={storm.far} onchange={set('far')} />
	<SliderRow id="storm-bolts" label="Visible bolts" min={0} max={1} step={0.05} value={storm.bolts} onchange={set('bolts')} />
	<SliderRow id="storm-clouds" label="Clouds" min={0} max={1} step={0.05} value={storm.clouds} onchange={set('clouds')} />
	<SliderRow id="storm-thunder" label="Thunder" min={0} max={1} step={0.05} value={storm.thunder} onchange={set('thunder')} />
	<PropRow label="Colour" valueBox={false}>
		{#snippet control()}
			<input id="storm-color" type="color" aria-label="Lightning colour" value={storm.color} onchange={(e) => setSceneStorm({ ...storm, color: e.currentTarget.value })} />
		{/snippet}
	</PropRow>
	<UiButton id="storm-test" size="sm" variant="outline" onclick={test}>Test strike</UiButton>
{/if}
<p class="text-[length:var(--fs-badge)] text-text-muted">
	For everyone in the scene, saved with it. Thunder plays in Play and Interact.
	{#if $reducedFlash}Flashing is reduced on this device (Settings ▸ Accessibility).{:else}Never more than two flashes a second.{/if}
</p>
