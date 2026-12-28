<script>
	import { loadPart } from '$lib/chunkReload.js';
	// 2.0 EDIT-06 — ONE LAZY MOUNT. Every part of the app that loads on first need is mounted through this:
	//   <Lazy load={() => import('./X.svelte')} />                    loads as it mounts (put it in an {#if})
	//   <Lazy load={...} when={$open} keep />                         loads the first time `when` is true and then
	//                                                                 STAYS MOUNTED, closed or open
	//   <Lazy load={...} {object} onclose={fn} />                     the part's own props, written as on the part
	//   <Lazy load={...} pick="AgentPanelsView" />                    a named export instead of the default
	//   <Lazy load={...}>{#snippet children(m)}...{/snippet}</Lazy>   the markup needs the module itself (a bind:, or
	//                                                                 a prop of the part named like one of these)
	//   {#snippet pending()}...{/snippet}                             what shows until the part has loaded
	// THE RULES (they were spread over five wrappers and 74 inline `{#await import()}` sites):
	// - RETRY is the BUILD's, not this component's: vite's preload helper hands every failed lazy import() to
	//   $lib/chunkReload retryImport ONCE (scripts/import-retry.cjs: a tab left open across a deploy, a phone that
	//   dropped one fetch). A retry here would be a second one (e2e stale-chunk A3 counts them). What this adds is
	//   that a load which still fails does NOT latch: `close` runs (the caller closes its store, answers its asker)
	//   and the next `when` tries again. Without `close` the failure goes on as an unhandled rejection, which is
	//   where the error reports and the "new version" notice listen.
	// - OFFLINE: a part first opened without a network is waited for ($lib/chunkReload loadPart): one note, no `close`, and
	//   it shows by itself when the network is back if `when` is still true. The key hold lets go meanwhile.
	// - KEY HOLD (`hold`, for a part that takes the keyboard when open: a modal, the palette): while `when` is
	//   true and the part is not mounted yet, every keydown is taken first (window, capture), so keys typed after
	//   the opening shortcut never run editor shortcuts; Escape runs `close`, the rest is dropped.
	// - `openOnly` (with `keep`): the part is first mounted while `when` is true; closed before its chunk landed,
	//   it waits for the next open (a part that restores things when it sees its store closed must not do that
	//   as its first act).
	// - THE PART'S PROPS ARE REST PROPS, never one object: each stays its own signal, as on an inline tag. Handed
	//   over as one `props={{...}}` object, a change to ANY of them re-ran every effect in the part that read ONE
	//   (found by e2e undo, 'redo restores the pose the object had when it left the scene': red with the object, green so).
	// - a part loaded once is shown again at once (the module is kept, no second wait).

	/**
	 * @type {{
	 *   load: () => Promise<any>,
	 *   when?: boolean,
	 *   keep?: boolean,
	 *   openOnly?: boolean,
	 *   hold?: boolean,
	 *   close?: () => void,
	 *   pick?: string,
	 *   pending?: import('svelte').Snippet,
	 *   children?: import('svelte').Snippet<[any]>
	 * } & Record<string, any>}
	 */
	let {
		load,
		when = true,
		keep = false,
		openOnly = false,
		hold = false,
		close,
		pick = 'default',
		pending,
		children,
		...rest
	} = $props();

	/** @type {any} */
	let mod = $state.raw(null);
	let loading = false;
	let waiting = $state(false); // for the network
	// keep: mounted once, mounted for good
	let latched = $state(false);

	function start() {
		if (mod || loading) return;
		loading = true;
		const done = loadPart(load, { onwait: () => (waiting = true) }).then((m) => {
			loading = waiting = false;
			mod = m;
		});
		done.catch((error) => {
			loading = waiting = false;
			if (!close) throw error; // unhandled on purpose: the error reports listen there
			console.error('lazy: a part did not load', error);
			close();
		});
	}
	// as it mounts, not an effect later: an {#if}-wrapped part starts its fetch in the same tick the inline
	// `{#await import()}` did
	// svelte-ignore state_referenced_locally
	if (when) start();
	$effect(() => {
		if (when) start();
	});

	const shown = $derived(!!mod && (keep ? latched || when || !openOnly : when));
	$effect(() => {
		if (shown && keep) latched = true;
	});
	const Part = $derived(mod?.[pick]);

	$effect(() => {
		if (!hold || !when || mod || waiting) return;
		/** @param {KeyboardEvent} e */
		const onKey = (e) => {
			e.stopImmediatePropagation();
			if (e.key !== 'Escape') return;
			e.preventDefault();
			close?.();
		};
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	});
</script>

{#if shown}
	{#if children}{@render children(mod)}{:else}<Part {...rest} />{/if}
{:else if pending && when}
	{@render pending()}
{/if}
