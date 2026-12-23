<script>
	// Configure Scene, Wind: the scene's wind (environment.wind, replicated scene data). A preset sets how hard and how
	// gusty it blows and keeps the heading; the sliders appear once there is wind.
	import Section from '../../ui/Section.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import Chips from '../../ui/Chips.svelte';
	import { environment, setWind } from '$lib/environment';
	import { windOf, MAX_WIND } from '$lib/wind/windOf.js';
	import { needWind } from '$lib/wind/windField.js';

	let { closed = false, note = '' } = $props();
	const wind = $derived(windOf($environment.wind));
	/** the wind's lazy file, presets included @type {any} */
	let rt = $state.raw(null);
	needWind().then((m) => (rt = m ?? null));
	const options = $derived(Object.keys(rt?.WIND_PRESETS ?? {}).map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1), id: 'scene-wind-' + k })));

	/** @param {string} key */
	function pick(key) {
		const p = rt.WIND_PRESETS[key];
		setWind(p && { ...p, direction: wind?.direction ?? p.direction });
	}
	/** @param {Partial<import('$lib/wind/windCore.js').Wind>} patch */
	const edit = (patch) => setWind({ ...wind, ...patch });
</script>

<Section variant="panel" label="Wind" {closed} {note} aliases={['breeze', 'gusts', 'storm', 'weather', 'sway']}>
	<Chips id="scene-wind-presets" label="Wind" {options} value={rt?.windPresetOf(wind)} onpress={pick} />
	{#if wind}
		<SliderRow id="scene-wind-strength" label="Strength (m/s)" min={0.5} max={MAX_WIND} step={0.5} value={wind.strength} onchange={(v) => edit({ strength: v })} />
		<SliderRow id="scene-wind-direction" label="Direction (°)" resetValue={0} min={-180} max={180} step={1} value={wind.direction} onchange={(v) => edit({ direction: v })} />
		<SliderRow id="scene-wind-gust" label="Gusts" min={0} max={1} step={0.05} value={wind.gust} onchange={(v) => edit({ gust: v })} />
	{/if}
	<p class="text-text-muted text-[length:var(--fs-badge)] italic">
		{wind
			? 'New plants, flags, jiggle and particles move in it, for everyone. Older ones follow once you set their wind to scene.'
			: 'No wind: each object moves by its own numbers.'}
	</p>
</Section>
