<script>
	import Lazy from '../shared/Lazy.svelte';
	// 57 — the character tools' lazy HOST: App mounts this one tiny component; each dialog's code
	// (and the retarget / VRM / rig code behind it) loads only when its store opens it.
	import { applyClipRequest, downloadRequest, skeletonTarget } from '$lib/characterUi.js';
</script>

{#if $applyClipRequest}
	<Lazy load={() => import('./ApplyClipDialog.svelte')} />
{/if}
{#if $downloadRequest}
	<Lazy load={() => import('./DownloadDialog.svelte')} />
{/if}
{#if $skeletonTarget}
	<Lazy load={() => import('./SkeletonWindow.svelte')} />
{/if}
