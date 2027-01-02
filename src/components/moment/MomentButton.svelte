<script>
	// 95 SM2 — the Play bar's Share a moment button (PlayBanner in the app, EmbedChrome for a
	// published game's player when its author allows moments). Shown only while the buffer records.
	// SM4: the first time it appears on a device, a short hint says what it does (and the key).
	import Icon from '../ui/Icon.svelte';
	import { isLocked, isVRMode } from '../../stores/sceneStore';
	import { momentStatus, openMoment, toggleMomentTake, momentHintSeen, markMomentHintSeen, MOMENT_KEY } from '$lib/moment/momentStores.js';

	/** @type {{id?: string, variant?: 'bar' | 'embed'}} */
	let { id = 'moment-share', variant = 'bar' } = $props();

	const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
	const shown = $derived($momentStatus.on && $isLocked === true && !$isVRMode);
	// moment-capture-controls: START / STOP. The record button is there whenever a take may start (it needs no
	// always-on buffer) and while one runs; it is a person's button: no AI tool presses it.
	const taking = $derived(!!$momentStatus.taking);
	const recordShown = $derived((taking || !!$momentStatus.canTake) && $isLocked === true && !$isVRMode);
	const clock = (/** @type {number} */ s) => Math.floor(s / 60) + ':' + String(Math.floor(s) % 60).padStart(2, '0');
	const recordLabel = $derived(
		taking
			? `Stop recording (${clock($momentStatus.takeSeconds ?? 0)} of ${clock($momentStatus.takeMax ?? 0)})`
			: `Record a clip: press again to stop, ${$momentStatus.takeMax ?? 60} s at most` + (coarse ? '' : ` (Shift+${MOMENT_KEY})`)
	);
	const label = coarse ? 'Share a moment: the last 10 s' : `Share a moment: the last 10 s (${MOMENT_KEY})`;

	let hint = $state(false);
	$effect(() => {
		if (!shown || momentHintSeen()) return;
		hint = true;
		markMomentHintSeen();
		const t = setTimeout(() => (hint = false), 7000);
		return () => clearTimeout(t);
	});
</script>

{#if recordShown}
	<span class="moment-wrap" data-variant={variant}>
		<button id="{id}-record" type="button" class="moment-btn moment-rec" class:taking aria-label={recordLabel} title={recordLabel} aria-pressed={taking} data-taking={taking ? '1' : '0'} onclick={() => toggleMomentTake()}>
			<span class="rec-mark" aria-hidden="true"></span>
			{#if taking}<span id="{id}-record-time" class="rec-time" role="timer">{clock($momentStatus.takeSeconds ?? 0)}</span>{/if}
		</button>
	</span>
{/if}
{#if shown}
	<span class="moment-wrap" data-variant={variant}>
		<button {id} type="button" class="moment-btn" data-hint={hint && coarse ? '1' : null} aria-label={label} title={label} onclick={() => openMoment()}>
			<Icon name="clapperboard" size={16} aria-hidden="true" />
		</button>
		{#if hint && !coarse}
			<!-- on a touch screen the tip would sit over the top HUD (a phone has no room under the bar): the button pulses instead -->
			<span id="moment-hint" class="moment-hint tp-ui hud-glass" role="status">
				{`Press ${MOMENT_KEY} to share the last 10 s`}
			</span>
		{/if}
	</span>
{/if}

<style>
	.moment-wrap {
		position: relative;
		display: inline-flex;
		pointer-events: auto;
	}
	.moment-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 34px;
		height: 34px;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--surface-1);
		color: var(--text);
		cursor: pointer;
	}
	.moment-btn:hover {
		background: var(--surface-2);
	}
	.moment-btn:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	/* Start / Stop: a red dot (record), a red square and the clock while it runs */
	.moment-rec {
		gap: 6px;
	}
	.moment-rec.taking {
		width: auto;
		padding: 0 10px;
		border-radius: 9999px;
		border-color: var(--danger);
	}
	.rec-mark {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--danger);
	}
	.moment-rec.taking .rec-mark {
		border-radius: 2px;
	}
	.rec-time {
		font-size: var(--fs-desc);
		font-variant-numeric: tabular-nums;
	}
	.moment-hint {
		position: absolute;
		top: calc(100% + 8px);
		left: 50%;
		transform: translateX(-50%);
		padding: 4px 10px;
		border-radius: var(--radius-window);
		white-space: nowrap;
		font-size: var(--fs-desc);
		color: var(--text-2);
		pointer-events: none;
	}
	/* a published game's chrome sits at the bottom-left: the hint goes above it */
	.moment-wrap[data-variant='embed'] .moment-hint {
		top: auto;
		bottom: calc(100% + 8px);
		left: 0;
		transform: none;
	}
	.moment-btn[data-hint='1'] {
		animation: moment-pulse 1.2s ease-in-out 5;
	}
	@keyframes moment-pulse {
		50% {
			box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 45%, transparent);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.moment-btn[data-hint='1'] {
			animation: none;
			outline: 2px solid var(--accent);
		}
	}
	@media (pointer: coarse) {
		.moment-btn {
			width: 44px;
			height: 44px;
		}
	}
</style>
