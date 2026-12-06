<script>
	// 36-export (E1) — THE "MADE WITH THEPROTOTYPE" BADGE. Drawn by the RUNTIME (never by an
	// exported page's HTML) on every published play link, every embed and every exported game:
	// `embedMode` is true for all three (an export boots as an embed for its whole life).
	//
	// There is deliberately NO prop, query parameter, config key or DOM attribute that hides it —
	// the export config does not even carry such a key (exportBoot copies known keys only). An
	// exported file is the owner's to edit, so this is a POLICY, stated in the docs, not DRM.
	//
	// Bottom-right, monochrome logo (a currentColor T + opaque dark-grey accent parts over a
	// theme-token pill), ~40% at rest and 85%
	// on hover/focus, where the words slide out. ≤ 28 px tall on coarse pointers, clear of the
	// safe-area insets, and lifted above anything that marks itself `data-hud-avoid` (36-touch's
	// action buttons). DOM never reaches a headset's eye buffer, and the badge also stands down
	// while a VR session runs. The click opens theprototype.app in a NEW tab — never the frame.
	import { onMount } from 'svelte';
	import { embedMode, embedSceneId, embedSource, embedBuild } from '$lib/playMode';
	import { gameIdentity } from '$lib/gameIdentity.js';
	import { isVRMode } from '../../stores/sceneStore';
	import { exportConfig } from '$lib/export/exportBoot.js';
	import { badgeHref, badgeRefFor, BADGE_TEXT } from '$lib/export/badge.js';
	import { BADGE_LOGO_BODY, BADGE_LOGO_LEG, BADGE_LOGO_TRIANGLE } from '$lib/export/badgeLogo.js'; // the artwork, shared with a moment's file
	import { avoidRects, liftAbove } from '$lib/play/hudAvoid.js';

	const BASE = 10;
	// 36-community (C4): the game id is known once the scene has LOADED (it is in the file), so the
	// link follows it — a pending remix still counts the original: that is the game being played
	// 63 PG3: CrazyGames allows no links out of a game ("no cross-promotions"): the badge is still
	// DRAWN in that preset (it has no off switch) but is not a link (QUESTIONS-63-export Q1)
	const noLink = exportConfig?.preset === 'crazygames';
	const href = $derived(
		badgeHref(badgeRefFor({ exportConfig, gameId: $gameIdentity?.gameId || '', sceneId: embedSceneId, source: embedSource, build: embedBuild }))
	);
	let lift = $state(BASE);
	/** @type {HTMLAnchorElement | null} */
	let el = $state(null);

	onMount(() => {
		// a handful of rect reads twice a second: the avoid set changes when a game's touch
		// layout does (an orientation change, the layout editor), never per frame
		const tick = () => {
			if (!el) return;
			const r = el.getBoundingClientRect();
			const vh = window.innerHeight;
			// the footprint at the DEFAULT place, so a lift is undone once the obstacle goes
			const box = { left: r.left, right: r.right, top: vh - BASE - r.height, bottom: vh - BASE };
			lift = liftAbove(box, avoidRects(), vh, BASE);
		};
		tick();
		const id = setInterval(tick, 500);
		window.addEventListener('resize', tick);
		return () => {
			clearInterval(id);
			window.removeEventListener('resize', tick);
		};
	});
</script>

{#if $embedMode && !$isVRMode}
	<a
		bind:this={el}
		id="made-with-tp"
		class="made-with-tp"
		href={noLink ? undefined : href}
		target={noLink ? undefined : '_blank'}
		rel={noLink ? undefined : 'noopener'}
		data-link={noLink ? 'off' : 'on'}
		aria-label={noLink ? BADGE_TEXT : BADGE_TEXT + ' — opens theprototype.app in a new tab'}
		title={BADGE_TEXT}
		style:--badge-lift="{lift}px"
	>
		<svg class="mwt-logo" viewBox="0 0 400 400" aria-hidden="true">
			<path fill="currentColor" d={BADGE_LOGO_BODY} />
			<!-- the two originally-green parts (#94c995 in static/logo.svg): the left leg and the small right
			     triangle, a SOLID dark grey (user, 1.21.0) — never translucent, so no game colour shows through -->
			<path class="mwt-accent" data-part="leg" d={BADGE_LOGO_LEG} />
			<path class="mwt-accent" data-part="triangle" d={BADGE_LOGO_TRIANGLE} />
		</svg>
		<span class="mwt-text">{BADGE_TEXT}</span>
	</a>
{/if}

<style>
	.made-with-tp {
		position: fixed;
		right: calc(env(safe-area-inset-right, 0px) + 10px);
		bottom: calc(env(safe-area-inset-bottom, 0px) + var(--badge-lift, 10px));
		/* one above the HUD, like the play ✕: a game's own overlay may not cover the credit,
		   and it still loses to modal / toast / menu */
		z-index: calc(var(--z-hud, 45) + 1);
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		max-width: 32px;
		padding: 0 7px;
		box-sizing: border-box;
		overflow: hidden;
		white-space: nowrap;
		border-radius: 9999px;
		border: 1px solid var(--border);
		background: color-mix(in srgb, var(--surface-1) 72%, transparent);
		color: var(--text);
		text-decoration: none;
		font: 600 12px/1 system-ui, sans-serif;
		opacity: 0.4;
		backdrop-filter: blur(4px);
		transition:
			opacity 0.15s ease,
			max-width 0.2s ease;
		user-select: none;
		touch-action: manipulation;
	}
	.made-with-tp:hover,
	.made-with-tp:focus-visible {
		opacity: 0.85;
		max-width: 240px;
	}
	.mwt-logo {
		flex: 0 0 auto;
		width: 18px;
		height: 18px;
	}
	/* the logo's accent parts (green in the full-colour logo): an OPAQUE NEUTRAL dark grey, so the
	   scene never shows through them and a green game cannot tint them. Deliberately not mixed from
	   the theme's ink/surface: that mix comes out light grey on Light and green on Green. The
	   badge-level opacity above (0.4 rest / 0.85 hover) still applies to the whole badge. */
	.mwt-accent {
		fill: rgb(88 88 88); /* tokens-ok: logo artwork — the user-set opaque neutral grey of the mark (1.21.0; export-zip asserts it), never theme-mixed */
		opacity: 1;
	}
	.mwt-text {
		flex: 0 0 auto;
	}
	/* phones: never taller than 28 px */
	@media (pointer: coarse), (max-width: 640px) {
		.made-with-tp {
			height: 26px;
			max-width: 26px;
			padding: 0 5px;
			font-size: 11px;
		}
		.mwt-logo {
			width: 15px;
			height: 15px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.made-with-tp {
			transition: none;
		}
	}
</style>
