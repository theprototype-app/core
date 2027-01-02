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

	let { part, chains = [] }: { part: 'menu' | 'panels' | 'keyboard' | 'measure'; chains?: { id: string; points: number[][]; item: boolean }[] } = $props();
</script>

{#if part === 'menu'}
	<VRMenu />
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
