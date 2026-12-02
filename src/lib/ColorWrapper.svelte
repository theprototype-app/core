<script>
	/** DOM element of the wrapper element */
	export let wrapper;
	/** indicator of the popup state */
	export let isOpen;
	/** if set to true, the wrapper should have a dialog role and be absolute. It should be relative otherwise */
	export let isDialog;
	import { colorAreaKeys } from '$lib/keyboardNav';
</script>

<!-- mac-keyboard-path-2: the 2D area is one tab stop (colorAreaKeys), and the picker is a named group when it is not a
     dialog (an aria-label on a role-less div names nothing) -->

<div
	class="wrapper"
	bind:this={wrapper}
	class:is-open={isOpen}
	role={isDialog ? 'dialog' : 'group'}
	aria-label="color picker"
	use:colorAreaKeys
>
	<slot />
</div>

<style>
	div {
		background-color: var(--cp-bg-color, white);
		margin: 0 10px 15px;
		/* 43 K2: as wide as its host allows, up to the picker's own 260px — a fixed 260px pushed a 250px
		   sidebar into sideways scrolling */
		box-sizing: border-box;
		width: calc(100% - 20px);
		max-width: 262px;
		container-type: inline-size;
		border: 1px solid var(--cp-border-color, black);
		border-radius: 8px;
		display: none;

		--text-input-margin: 5px 5px 6px;
		--picker-radius: 8px 8px 0 0;
		--picker-width: 100cqw;
		--picker-height: 200px;
	}
	.is-open {
		display: flex;
		flex-direction: column;
	}
	/* [role='dialog'] {
            position: absolute;
            top: calc(var(--input-size, 25px) + 12px);
            left: 0;
            z-index: var(--picker-z-index, 2);
        } */
	div:not([role='dialog']) {
		display: inline-flex;
		flex-direction: column;
	}
</style>
