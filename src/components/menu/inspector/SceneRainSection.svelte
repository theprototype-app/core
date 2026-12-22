<script>
	// Configure Scene, Rain and wetness: scene data on the environment state (saved, sent to everyone, undone like the
	// sky). Presets first, then the sliders. A slider or preset shows its result at once; Start rain and Stop rain
	// take the scene's own soak and dry times. Lazy: Inspector imports this file when the section renders.
	import Chips from '../../ui/Chips.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Button from '../../ui/Button.svelte';
	import { environment } from '$lib/environment';
	import { setSceneRain } from '$lib/weather/wetActions.js';
	import { RAIN_DEFAULTS } from '$lib/weather/rainCore.js';
	import { RAIN_PRESETS, rainPresetOf } from '$lib/weather/rainPresets.js';

	const rain = $derived($environment.rain ?? RAIN_DEFAULTS);
	const preset = $derived(rainPresetOf($environment.rain));
	/** @param {string} key */
	function pick(key) {
		const p = RAIN_PRESETS.find((x) => x.value === key);
		if (p) setSceneRain(p.rain, 0);
	}
</script>

<Chips label="Rain presets" options={RAIN_PRESETS} value={preset} onpress={pick} />
<SliderRow id="scene-rain-level" label="Wetness" resetValue={0} value={rain.level} onchange={(v) => setSceneRain({ level: v }, 0)} />
<SliderRow id="scene-rain-puddles" label="Puddles" resetValue={RAIN_DEFAULTS.puddles} value={rain.puddles} onchange={(v) => setSceneRain({ puddles: v }, 0)} />
<div class="flex gap-1">
	<Button id="scene-rain-start" onclick={() => setSceneRain({ level: rain.level || 0.8 })} disabled={rain.level > 0}>Start rain</Button>
	<Button id="scene-rain-stop" onclick={() => setSceneRain({ level: 0 })} disabled={!(rain.level > 0)}>Stop rain</Button>
</div>
<SliderRow id="scene-rain-soak" label="Gets wet in (s)" resetValue={RAIN_DEFAULTS.soak} max={120} step={1} decimals={0} value={rain.soak} onchange={(v) => setSceneRain({ soak: v }, undefined)} />
<SliderRow id="scene-rain-dry" label="Dries in (s)" resetValue={RAIN_DEFAULTS.dry} max={600} step={1} decimals={0} value={rain.dry} onchange={(v) => setSceneRain({ dry: v }, undefined)} />
<Toggle id="scene-rain-fall" label="Show falling rain" checked={rain.fall} onchange={(/** @type {boolean} */ v) => setSceneRain({ fall: v }, 0)} />
<Toggle id="scene-rain-shelter" label="Roofs keep the rain off" checked={rain.shelter} onchange={(/** @type {boolean} */ v) => setSceneRain({ shelter: v }, 0)} />
<p class="text-[length:var(--fs-badge)] text-text-muted">For everyone in the scene, saved with it. Puddles take three times as long to dry.</p>
