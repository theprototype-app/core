<script lang="ts">
	// play-diet-195: the in-headset panels that read the VR controls (radial menu, stats card, chat, settings,
	// join approvals, the keyboard, the tour panel). One lazy chunk, mounted by Scene once the VR controls
	// are loaded (vrControlsLazy: entering VR awaits them), so a flat-screen boot fetches none of it.
	import VRMenu from './VRMenu.svelte';
	import VRStats from './VRStats.svelte';
	import VRKeyboard from './VRKeyboard.svelte';
	import VRChatPanel from './VRChatPanel.svelte';
	import VRSettingsPanel from './VRSettingsPanel.svelte';
	import VRPeerApprove from './VRPeerApprove.svelte';
	import VRMeasureLabels from '../VRMeasureLabels.svelte';
	import TourVRPanel from '../tours/TourVRPanel.svelte';
	import { vrMenuStyle, vrMyStyle, vrModuleStyle } from '$lib/vr/prefs.js';
	import { ensureMyStyles, myStyleAway, moduleStyles } from '$lib/vr/myStyleState.js';
	// a chosen style whose file or module is not there now: Round is drawn, the choice is kept
	const styleAway = $derived($vrModuleStyle ? !$moduleStyles.some((s) => $vrModuleStyle === `mod:${s.moduleId}:${s.n}`) : !!$vrMyStyle && $myStyleAway);
	// a style file of the person's own is the chosen look: start its watcher (it loads the Explorer)
	$effect(() => {
		if ($vrMyStyle && $vrMenuStyle === 'tablet') void ensureMyStyles();
	});

	let { part, chains = [] }: { part: 'menu' | 'panels' | 'keyboard' | 'measure'; chains?: { id: string; points: number[][]; item: boolean }[] } = $props();
</script>

{#if part === 'menu'}
	<!-- one list, many looks (vr/menuList.js): a style other than the round menu loads when it is chosen; while it
	     loads, and if it cannot load, the round menu is there -->
	{#if $vrMenuStyle === 'tablet' && !styleAway}
		{#await import('./VRMenuTablet.svelte')}
			<VRMenu />
		{:then tablet}
			<tablet.default />
		{:catch}
			<VRMenu />
		{/await}
	{:else}
		<VRMenu />
	{/if}
	<VRStats />
{:else if part === 'panels'}
	<VRChatPanel />
	<VRSettingsPanel />
	<VRPeerApprove />
{:else if part === 'measure'}
	<VRMeasureLabels {chains} />
{:else}
	<VRKeyboard />
	<TourVRPanel />
{/if}
