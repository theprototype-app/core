<script>
	// Inspector, an object's own wetness (userData.wet: saved, sent, undone). Lazy with the section that shows it.
	import SliderRow from '../../ui/SliderRow.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import HairRows from './HairRows.svelte';
	import FurRows from './FurRows.svelte';
	import { objectsGroup } from '../../../stores/sceneStore';
	import { setObjectWet } from '$lib/weather/wetActions.js';
	import { wetOf } from '$lib/weather/rainCore.js';

	/** @type {{ uuid: string }} */
	let { uuid } = $props();
	/** @param {any} group @param {string} id */
	const read = (group, id) => wetOf(group?.getObjectByProperty('uuid', id)?.userData?.wet) ?? { amount: 0, rain: true };
	const wet = $derived(read($objectsGroup, uuid));
</script>

<SliderRow id="object-wetness" label="Wetness" resetValue={0} value={wet.amount} onchange={(v) => setObjectWet(uuid, { amount: v }, { gesture: true })} />
<Toggle id="object-rain-reaches" label="Rain reaches it" checked={wet.rain} onchange={(/** @type {boolean} */ v) => setObjectWet(uuid, { rain: v })} />
<HairRows {uuid} />
<FurRows {uuid} />
