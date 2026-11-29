<script>
	// 108 M2 — THE PERSON'S PREVIEW: the graph in scope on the sample sphere, the same sandbox an app's
	// preview_shader draws in (shaderCodeGuard: its own scene, a fixed light, a plain backdrop, read back
	// from a render target of its own). It redraws a moment after an edit, only while this tab is open,
	// and never changes the document. Your own GLSL is drawn only once this device runs it (it passed the
	// device's own test); a post effect has no surface, so it says where to look instead.
	import { shaderGraphs, shaderGraphOf, candidateMaterial, shaderCodeRunState } from '$lib/shaderGraph';
	import { sandboxPicture, previewBaseMaterial } from '$lib/shaderCodeGuard';
	import Icon from '../ui/Icon.svelte';

	let { scope = /** @type {string | null} */ (null) } = $props();

	let url = $state('');
	let note = $state('');
	let busy = $state(false);
	let seq = 0;
	const doc = $derived(scope ? (/** @type {any} */ ($shaderGraphs)[scope] ?? null) : null);

	async function draw() {
		const mine = ++seq;
		const d = scope ? shaderGraphOf(scope) : null;
		const say = (/** @type {string} */ text) => {
			if (mine !== seq) return;
			url = '';
			note = text;
			busy = false;
		};
		if (!d || !scope) return say('Nothing to draw: this scope has no shader yet.');
		if (d.domain === 'post') return say('A post effect has no surface to put on a sphere: it shows in the viewport.');
		if (d.code?.use === true && shaderCodeRunState(scope) !== 'running') return say('Your GLSL is not running on this device yet, so it is not drawn here.');
		busy = true;
		const built = await candidateMaterial(d, previewBaseMaterial());
		if ('errors' in built) return say(built.errors[0] ?? 'The graph does not compile.');
		if ('skip' in built) return say('This backend draws only on its own object.');
		try {
			if (mine !== seq) return;
			const pic = await sandboxPicture(built.material, { size: 192 });
			if (mine !== seq) return;
			if (pic.status === 'ok' && pic.dataUrl) {
				url = pic.dataUrl;
				note = '';
			} else say(pic.errors[0] ?? 'No preview.');
		} finally {
			built.material.dispose?.();
			if (mine === seq) busy = false;
		}
	}

	// a slider drag writes many times a second: draw once it settles
	$effect(() => {
		void doc;
		void scope;
		const timer = setTimeout(draw, 400);
		return () => clearTimeout(timer);
	});
</script>

<div class="shader-props-body shader-preview" id="shader-preview">
	<div class="shader-preview-head">
		<div class="shader-props-title">Preview</div>
		<button class="ui-button-quiet shader-preview-redo" id="shader-preview-redo" title="Draw it again" aria-label="Draw the preview again" onclick={draw} disabled={busy}>
			<Icon name="refresh-cw" size={14} aria-hidden="true" />
		</button>
	</div>
	{#if url}
		<img class="shader-preview-img" id="shader-preview-img" src={url} alt="This shader on a sample sphere" width="192" height="192" />
	{/if}
	{#if note}
		<p class="shader-hint" id="shader-preview-note">{note}</p>
	{/if}
	<p class="shader-hint">A sample sphere under a fixed light: only this shader, nothing of the scene.</p>
</div>

<style>
	.shader-preview-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.shader-preview-redo {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 2px;
	}
	.shader-preview-img {
		display: block;
		width: 100%;
		max-width: 192px;
		height: auto;
		aspect-ratio: 1;
		border-radius: 4px;
		border: 1px solid var(--border);
		background: var(--surface-inset);
	}
</style>
