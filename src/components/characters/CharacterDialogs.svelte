<script>
	import { notOnServer } from '$lib/lazyParts'; // 2.0 EDIT-07: the server build holds no import() of a first-open part (its stylesheet would load at boot)
	import Lazy from '../shared/Lazy.svelte';
	// 57 — the character tools' lazy HOST: App mounts this one tiny component; each dialog's code
	// (and the retarget / VRM / rig code behind it) loads only when its store opens it.
	import { animationsRequest, downloadRequest, skeletonTarget } from '$lib/characterUi.js';
</script>

{#if $animationsRequest}
	<!-- it does not block the scene: asked for again from another figure, it opens on that one -->
	{#key $animationsRequest}
		<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./AnimationsWindow.svelte')} />
	{/key}
{/if}
{#if $downloadRequest}
	<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./DownloadDialog.svelte')} />
{/if}
{#if $skeletonTarget}
	<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./SkeletonWindow.svelte')} />
{/if}
