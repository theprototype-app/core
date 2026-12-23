<script>
	// Inspector, an object's fur or grass (userData.fur: saved, sent, undone). Rides ObjectWetRows' lazy file.
	import Chips from '../../ui/Chips.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import PropRow from '../../ui/PropRow.svelte';
	import { objectsGroup } from '../../../stores/sceneStore';
	import { setObjectFur } from '$lib/fur/furActions.js';
	import { furOf, furPresetOf, FUR_DEFAULTS, FUR_PRESETS } from '$lib/fur/furCore.js';

	/** @type {[string, string][]} */
	const areas = [
		['face', 'Face'],
		['ears', 'Ears'],
		['neck', 'Neck and chest'],
		['back', 'Back'],
		['belly', 'Belly'],
		['legs', 'Legs'],
		['tail', 'Tail'],
		['mane', 'Mane and long tail']
	];
	const FOX = '#b06a30'; // tokens-ok: a fur colour default (data, not UI)

	/** @type {{ uuid: string }} */
	let { uuid } = $props();
	/** @param {any} group @param {string} id */
	const read = (group, id) => group?.getObjectByProperty('uuid', id)?.userData?.fur;
	const raw = $derived(read($objectsGroup, uuid));
	const fur = $derived(furOf(raw));
	/** lengths by body part need bones to go by @param {any} group @param {string} id */
	const boned = (group, id) => {
		let has = false;
		group?.getObjectByProperty('uuid', id)?.traverse((/** @type {any} */ o) => (has ||= !!o.isSkinnedMesh));
		return has;
	};
	const bones = $derived(boned($objectsGroup, uuid));
	const grass = $derived(fur?.kind === 'grass');
	/** @param {any} from @param {string} key @returns {number} */
	const num = (from, key) => from[key];
	const looks = [{ value: 'none', label: 'None' }, ...FUR_PRESETS.map(({ value, label }) => ({ value, label }))];
	/** @type {[string, string][]} */
	const sliders = [
		['density', 'Thickness'],
		['lie', 'Lies flat'],
		['clump', 'Tufts'],
		['messy', 'Messy'],
		['variation', 'Hair variation'],
		['shine', 'Shine'],
		['sway', 'Moves in the wind']
	];
	const combs = [
		{ value: 'back', label: 'Back' },
		{ value: 'down', label: 'Down' },
		{ value: 'up', label: 'Up' },
		{ value: 'out', label: 'Forward' }
	];
	/** @type {['color' | 'tip', string][]} */
	const colours = [
		['color', 'Fur colour'],
		['tip', 'Tip colour']
	];
</script>

<Chips label="Fur and grass" options={looks} value={furPresetOf(raw)} onpress={(/** @type {string} */ v) => setObjectFur(uuid, v === 'none' ? null : { preset: v })} />
{#if fur}
	<SliderRow id="fur-length" label={grass ? 'Height in metres' : 'Length'} min={grass ? 0.01 : 0.002} max={grass ? 2 : 0.3} step={0.001} decimals={3} resetValue={grass ? 0.06 : FUR_DEFAULTS.length} value={fur.length} onchange={(v) => setObjectFur(uuid, { length: v }, { gesture: true })} />
	{#each sliders as [key, label] (key)}
		<SliderRow id={'fur-' + key} {label} resetValue={num(FUR_DEFAULTS, key)} value={num(fur, key)} onchange={(v) => setObjectFur(uuid, { [key]: v }, { gesture: true })} />
	{/each}
	{#each colours as [key, label] (key)}
		<PropRow {label} changed={!!fur[key]} onreset={() => setObjectFur(uuid, { [key]: null })} resetLabel="Use the object's own colour">
			{#snippet control()}
			<input type="color" id={'fur-' + key} class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label={label} value={fur[key] ?? FOX} oninput={(e) => setObjectFur(uuid, { [key]: e.currentTarget.value }, { gesture: true })} />
			{/snippet}
		</PropRow>
	{/each}
	{#if !grass && bones}
		<PropRow label="Length and direction">
			{#snippet control()}
			<Segmented id="fur-rule" label="Fur length and direction" options={[{ value: 'none', label: 'Same all over' }, { value: 'animal', label: 'By body part' }]} value={fur.rule ?? 'none'} onchange={(/** @type {string} */ v) => setObjectFur(uuid, { rule: v })} />
			{/snippet}
		</PropRow>
		{#if fur.rule}
			{#each areas as [key, label] (key)}
				<SliderRow id={'fur-area-' + key} {label} max={2} resetValue={key === 'mane' ? 0 : 1} value={fur.areas?.[key] ?? (key === 'mane' ? 0 : 1)} onchange={(v) => setObjectFur(uuid, { areas: { [key]: v } }, { gesture: true })} />
			{/each}
		{/if}
	{/if}
	{#if !grass && !fur.rule}
		<PropRow label="Combed">
			{#snippet control()}
			<Segmented id="fur-comb" label="Fur combed" options={combs} value={fur.comb} onchange={(/** @type {string} */ v) => setObjectFur(uuid, { comb: v })} />
			{/snippet}
		</PropRow>
	{/if}
{/if}
