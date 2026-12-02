<script>
	// play-start-choice: THIS DEVICE'S "Play starts from" — one store (playStart.js), three places: the Play button's
	// menu, Settings and Configure Scene (badged "Only you" there: it is never saved in the scene or sent).
	import ThemedSelect from '../ui/ThemedSelect.svelte';
	import { playStartFrom, setPlayStartFrom, START_CHOICES, START_LABELS } from '$lib/playStart';

	/** @type {{id?: string}} */
	let { id = undefined } = $props();
	const items = START_CHOICES.map((c) => ({ value: c, name: START_LABELS[c] }));
</script>

<ThemedSelect {id} {items} title="Where Play starts on this device" value={$playStartFrom} onchange={(v) => setPlayStartFrom(v)} />
