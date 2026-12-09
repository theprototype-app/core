<script module>
	/** 36 I4: what the settings search should also match for this section (labels are searched
	 * already; these are the words people type for it). */
	export const keywords = ['touch', 'mobile', 'phone', 'tablet', 'buttons', 'joystick', 'stick', 'jump', 'fire', 'haptic', 'vibrate', 'vibration', 'feedback', 'layout', 'on-screen'];
</script>

<script>
	// 36 U8: SETTINGS ▸ TOUCH CONTROLS — its own section file (the settings hot spot rule:
	// Settings.svelte gains one import and one line). Every value here is a LOCAL per-device pref
	// (touchActions: safeStorage), the gamepadPrefs family — never replicated, never saved into a scene.
	//
	// 37-settings (R21, docs/settings-inventory.md §3.4): on the redesign kit. "Button looks" is a
	// 3-column TILE grid (icon, name, Default / Custom); a tile opens that button's SUB-PAGE in the
	// content area ("Touch controls › Jump": released + pressed image, tint, size, the default look)
	// instead of ten controls crammed into one row. Same stores, same keys.
	import { getContext } from 'svelte';
	import { get } from 'svelte/store';
	import AccordionItem from './SettingsSection.svelte';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Slider from '../../ui/Slider.svelte';
	import Button from '../../ui/Button.svelte';
	import TouchActionButton from '../../play/TouchActionButton.svelte';
	import { settingsOpen, settingsSection, showToast } from '../../../stores/appStore.js';
	import { NAV_CONTEXT } from '$lib/settingsNav';
	import { itemBlob } from '$lib/explorer';
	import { touchLookSpeed, setTouchLookSpeed, TOUCH_LOOK_SPEED_RANGE } from '$lib/touchControls';
	import {
		BUILTIN_ACTIONS,
		MAX_TEXTURE_BYTES,
		TEXTURE_SCALE_RANGE,
		touchPrefs,
		setTouchPrefs,
		TOUCH_AUTOHIDE_MS,
		touchTextures,
		setTouchTexture,
		clearTouchTexture,
		normalizeAction,
		resetTouchLayout,
		openTouchLayoutEditor
	} from '$lib/touchActions';
	import { touchSpec } from '$lib/touchSpec';
	import { uiHapticPrefs, setUiHapticPrefs, uiHapticsSupport, exitPlayRemark } from '$lib/uiHaptics';
	import { gameId } from '$lib/gameSettings';
	// 105 T1: the picker and its leaf are lazy (boot rule) — loaded on the first press
	/** @param {any} opts */
	const pickFromExplorer = (opts) => import('$lib/explorerPick.js').then((m) => m.pickFromExplorer(opts));

	/** while the settings search has a query, the section is open so its rows can match */
	let { searching = false } = $props();

	const nav = /** @type {any} */ (getContext(NAV_CONTEXT));
	const sub = nav?.sub;

	let open = $state(false);
	/** the expansion before a search opened the section, restored when it clears
	 * @type {boolean | null} */
	let beforeSearch = null;
	$effect(() => {
		if ($settingsOpen) open = $settingsSection === 'touch';
	});
	$effect(() => {
		const on = searching;
		if (on && beforeSearch === null) {
			beforeSearch = open;
			open = true;
		} else if (!on && beforeSearch !== null) {
			open = beforeSearch;
			beforeSearch = null;
		}
	});

	/** the built-in actions, then whatever the scene on screen adds (a module's own)
	 * @param {import('$lib/touchActions').TouchControlsSpec} spec
	 * @returns {import('$lib/touchActions').TouchAction[]} */
	function actionList(spec) {
		/** @type {import('$lib/touchActions').TouchAction[]} */
		const list = [];
		for (const id of Object.keys(BUILTIN_ACTIONS)) {
			const a = normalizeAction(id);
			if (a) list.push(a);
		}
		for (const a of spec.actions) if (!BUILTIN_ACTIONS[a.id]) list.push(a);
		return list;
	}
	const actions = $derived(actionList($touchSpec));
	/** the action whose sub-page is open ("touch:<id>") */
	const editing = $derived($sub?.id?.startsWith('touch:') ? (actions.find((a) => 'touch:' + a.id === $sub.id) ?? null) : null);

	// 103 (H13): Touch feedback — the level, the four kinds, a slider to try it on
	const FEEDBACK_LEVELS = [
		{ value: 'off', label: 'Off' },
		{ value: 'light', label: 'Light' },
		{ value: 'medium', label: 'Medium' },
		{ value: 'strong', label: 'Strong' }
	];
	const FEEDBACK_KINDS = /** @type {const} */ ([
		['buttons', 'Buttons and switches', 'Switches, choices, tabs and the on-screen game buttons.'],
		['values', 'Sliders and values', 'A tick per step, a firmer one at the default and at the ends.'],
		['snap', 'Snapping', 'When a move, a key or a UV point snaps into place.'],
		['gestures', 'Gestures', 'A long press, picking up a card or a tab.']
	]);
	const feedbackSupport = uiHapticsSupport();
	const feedbackReason = feedbackSupport.ios ? 'iPhone and iPad cannot vibrate for a web page: Safari has no vibration.' : 'This browser cannot vibrate.';
	let tryValue = $state(5);

	// play-hud-options (owner, 6 Dec): three choices. The stored values stay the old ones (Shown = 'auto', Hidden =
	// 'never'), so nobody's setting changed; an old 'always' still reads and shows here as Shown.
	const VISIBILITY = [
		{ value: 'auto', label: 'Shown' },
		{ value: 'autohide', label: 'Auto-hide' },
		{ value: 'never', label: 'Hidden' }
	];
	const AUTOHIDE_S = Math.round(TOUCH_AUTOHIDE_MS / 1000);

	function editLayout() {
		settingsOpen.set(false);
		openTouchLayoutEditor();
	}

	function resetLayouts() {
		resetTouchLayout('game', get(gameId));
		resetTouchLayout('global', get(gameId));
		showToast('Touch layout reset to the default arrangement');
	}

	/** @param {Blob} blob @returns {Promise<string | null>} */
	function blobToDataUrl(blob) {
		if (blob.size > MAX_TEXTURE_BYTES) {
			showToast('That image is too big for a button (max ' + Math.round(MAX_TEXTURE_BYTES / 1024) + ' KB)');
			return Promise.resolve(null);
		}
		return new Promise((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
			reader.onerror = () => resolve(null);
			reader.readAsDataURL(blob);
		});
	}

	/** @param {string} state @returns {'released' | 'pressed'} */
	const asState = (state) => (state === 'pressed' ? 'pressed' : 'released');
	/** @param {import('$lib/touchActions').TouchTexture | null} tex @param {string} state */
	const texHas = (tex, state) => !!tex?.[asState(state)];

	/** @param {string} id @param {string} state @param {any} e */
	async function onUpload(id, state, e) {
		const input = e.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (!/^image\/(png|svg\+xml|jpeg|webp|gif)$/.test(file.type)) {
			showToast('Pick a PNG or SVG image');
			return;
		}
		const url = await blobToDataUrl(file);
		if (url) setTouchTexture(id, { [asState(state)]: url });
	}

	/** 105 T1: the shared Explorer picker (thumbnails, search, folders, recent) @param {string} id @param {string} state */
	async function onExplorerPick(id, state) {
		const picked = await pickFromExplorer({ title: 'Pick the ' + (state === 'pressed' ? 'pressed' : 'released') + ' image', accept: ['image', '.svg'] });
		if (!picked) return;
		const itemId = picked.id;
		const blob = await itemBlob(itemId);
		if (!blob) {
			showToast('That file is not on this device yet');
			return;
		}
		const typed = blob.type ? blob : new Blob([blob], { type: /\.svg$/i.test(picked.name ?? '') ? 'image/svg+xml' : 'image/png' });
		const url = await blobToDataUrl(typed);
		if (url) setTouchTexture(id, { [asState(state)]: url });
	}

	/** @type {Record<string, HTMLInputElement>} */
	const fileInputs = {};
	/** @param {string} id */
	const safeId = (id) => id.replace(/[^\w-]/g, '_');
</script>

<AccordionItem bind:open>
	{#snippet header()}<span id="settings-touch-header" data-tour="settings-touch">Touch controls</span>{/snippet}
	<div class="settings-page-body" data-keywords={keywords.join(' ')}>
		{#if editing}
			{@const tex = $touchTextures[editing.id] ?? null}
			<Section variant="card" label="Preview">
				<div class="tcs-previews" data-touch-texture={editing.id}>
					<span class="tcs-preview"><TouchActionButton action={editing} size={56} texture={tex} /><span class="tcs-cap">Released</span></span>
					<span class="tcs-preview"><TouchActionButton action={editing} size={56} texture={tex} pressed={true} /><span class="tcs-cap">Pressed</span></span>
				</div>
			</Section>
			<Section variant="card" label="Images">
				{#each [['released', 'Released image'], ['pressed', 'Pressed image']] as [state, label] (state)}
					<SettingRow id={'row-touch-' + state} {label} description="A PNG or SVG, up to 160 KB." wide>
						<Button size="sm" variant="outline" id={'touch-tex-upload-' + state + '-' + safeId(editing.id)} onclick={() => fileInputs[editing.id + state]?.click()}>Upload…</Button>
						<input
							type="file"
							accept="image/png,image/svg+xml,.png,.svg"
							style="display: none"
							bind:this={fileInputs[editing.id + state]}
							data-touch-tex-file={editing.id + ':' + state}
							onchange={(e) => onUpload(editing.id, state, e)}
						/>
						<Button size="sm" variant="outline" icon="folder-open" id={'touch-tex-explorer-' + state + '-' + safeId(editing.id)} label={'Pick a ' + label.toLowerCase() + ' from Explorer'} onclick={() => onExplorerPick(editing.id, state)}>From Explorer…</Button>
						{#if texHas(tex, state)}
							<Button size="sm" variant="ghost" label={'Clear the ' + label.toLowerCase()} onclick={() => setTouchTexture(editing.id, { [asState(state)]: undefined })}>Clear</Button>
						{/if}
					</SettingRow>
				{/each}
			</Section>
			<Section variant="card" label="Look">
				<SettingRow id="row-touch-tint" label="Tint" description="Colours the button’s icon or image.">
					<input
						type="color"
						class="tcs-color"
						value={tex?.tint ?? '#ffffff' /* tokens-ok: the tint picker's starting value (user data) */}
						onchange={(e) => setTouchTexture(editing.id, { tint: e.currentTarget.value })}
						aria-label={'Tint for ' + editing.label}
					/>
				</SettingRow>
				<SettingRow id="row-touch-size" label="Size" description="The icon’s size inside the button.">
					<Slider
						id="touch-tex-size"
						label={'Icon size for ' + editing.label}
						min={TEXTURE_SCALE_RANGE.min}
						max={TEXTURE_SCALE_RANGE.max}
						step={0.05}
						value={tex?.scale ?? 1}
						format={(v) => v.toFixed(2) + '×'}
						onchange={(v) => setTouchTexture(editing.id, { scale: v })}
					/>
				</SettingRow>
				{#if tex}
					<SettingRow id="row-touch-default" label="Use the default look" description="Drops the images, tint and size of this button.">
						<Button size="sm" variant="outline" onclick={() => clearTouchTexture(editing.id)}>Default look</Button>
					</SettingRow>
				{/if}
			</Section>
		{:else}
			<Section variant="card" label="On-screen controls" badge="This device">
				<SettingRow id="row-touch-visibility" label="Show touch controls" description={`In Play on a touch screen. Auto-hide fades them out ${AUTOHIDE_S} s after your last touch; touch anywhere to bring them back.`}>
					<Segmented id="touch-visibility" label="Show touch controls" options={VISIBILITY} value={$touchPrefs.visibility === 'always' ? 'auto' : $touchPrefs.visibility} onchange={(v) => setTouchPrefs({ visibility: /** @type {any} */ (v) })} />
				</SettingRow>
				<SettingRow id="row-touch-exit" label="Show the exit button" description={`The X that ends Play on a touch screen. ${exitPlayRemark(feedbackSupport)}`} keywords="close quit leave stop x">
					<Toggle id="touch-show-exit" label="Show the exit button" checked={$touchPrefs.showExit} onchange={(on) => setTouchPrefs({ showExit: on })} />
				</SettingRow>
				<SettingRow id="row-play-dot" label="Show the centre dot" description="The dot in the middle of the view in Play, on every device." keywords="crosshair reticle center">
					<Toggle id="touch-show-dot" label="Show the centre dot" checked={$touchPrefs.showDot} onchange={(on) => setTouchPrefs({ showDot: on })} />
				</SettingRow>
				<SettingRow id="row-touch-in-edit" label="Show in edit" description="Also draw the action buttons while editing.">
					<Toggle id="touch-show-in-edit" label="Show in edit" checked={$touchPrefs.showInEdit} onchange={(on) => setTouchPrefs({ showInEdit: on })} />
				</SettingRow>
				<SettingRow id="row-touch-look" label="Look speed" description="How far a drag on the right half turns the view.">
					<Slider
						id="touch-look-speed"
						label="Touch look speed"
						min={TOUCH_LOOK_SPEED_RANGE.min}
						max={TOUCH_LOOK_SPEED_RANGE.max}
						step={0.05}
						value={$touchLookSpeed}
						format={(v) => v.toFixed(2) + '×'}
						onchange={(v) => setTouchLookSpeed(v)}
					/>
				</SettingRow>
				<SettingRow id="row-touch-layout" label="Layout" description="Move, resize and fade the stick and buttons, per game or for all." wide>
					<Button id="touch-reset-layout" size="sm" variant="outline" onclick={resetLayouts}>Reset</Button>
					<Button id="touch-edit-layout" data-tour="touch-edit-layout" size="sm" variant="outline" onclick={editLayout}>Edit layout</Button>
				</SettingRow>
			</Section>
			<Section variant="card" label="Touch feedback" badge="This device">
				{#if feedbackSupport.ok}
					<SettingRow id="row-touch-feedback" label="Touch feedback" description="On phones: a short vibration when you touch a control. Off when your device asks for reduced motion." keywords="vibrate vibration haptics haptic tick">
						<Segmented id="touch-feedback-level" label="Touch feedback" options={FEEDBACK_LEVELS} value={$uiHapticPrefs.level} onchange={(v) => setUiHapticPrefs({ level: /** @type {any} */ (v) })} />
					</SettingRow>
					{#each FEEDBACK_KINDS as [kind, label, description] (kind)}
						<SettingRow id={'row-touch-feedback-' + kind} {label} {description} keywords="vibrate vibration haptics">
							<Toggle id={'touch-feedback-' + kind} {label} disabled={$uiHapticPrefs.level === 'off'} checked={$uiHapticPrefs[kind]} onchange={(on) => setUiHapticPrefs({ [kind]: on })} />
						</SettingRow>
					{/each}
					<SettingRow id="row-touch-feedback-try" label="Try it" description="Drag it: a tick per step, a firmer one at 5, a bump at each end.">
						<Slider id="touch-feedback-try" label="Try touch feedback" min={0} max={10} step={1} defaultValue={5} value={tryValue} onchange={(v) => (tryValue = v)} />
					</SettingRow>
				{:else}
					<SettingRow id="row-touch-feedback" label="Touch feedback" description={feedbackReason} keywords="vibrate vibration haptics haptic tick">
						<span class="tcs-cap" data-feedback-unsupported>Not available</span>
					</SettingRow>
				{/if}
			</Section>
			<Section variant="card" label="Button looks">
				<SettingRow id="row-touch-looks" label="Button looks" description="Pick one to change its images, tint and size." keywords="images icons textures look">
					{#snippet extra()}
						<div class="tcs-grid">
							{#each actions as action (action.id)}
								{@const tex = $touchTextures[action.id] ?? null}
								<button
									type="button"
									class="tcs-tile"
									data-touch-tile={action.id}
									onclick={() => nav.openSub('touch:' + action.id, action.label, 'touchcontrols')}
								>
									<TouchActionButton {action} size={40} texture={tex} />
									<span class="tcs-tile-name">{action.label}</span>
									<span class="tcs-tile-state" class:tcs-custom={!!tex}>{tex ? 'Custom' : 'Default'}</span>
								</button>
							{/each}
						</div>
					{/snippet}
				</SettingRow>
			</Section>
		{/if}
	</div>
</AccordionItem>

<style>
	.settings-page-body {
		display: contents;
	}
	.tcs-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}
	.tcs-tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		min-height: 44px;
		padding: 12px 6px 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-card, 10px);
		background: var(--surface-inset);
		color: var(--text);
		font: inherit;
		cursor: pointer;
	}
	.tcs-tile:hover {
		border-color: var(--border-strong);
		background: var(--surface-hover);
	}
	.tcs-tile-name {
		font-size: var(--fs-body);
		font-weight: 500;
	}
	.tcs-tile-state {
		font-size: var(--fs-badge, 11px);
		color: var(--text-faint);
	}
	.tcs-custom {
		color: var(--accent-text);
	}
	.tcs-previews {
		display: flex;
		gap: 28px;
		padding: 16px 18px;
	}
	.tcs-preview {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
	}
	.tcs-cap {
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.tcs-color {
		width: 40px;
		height: 28px;
		padding: 0;
		border: 1px solid var(--border-input);
		border-radius: 6px;
		background: transparent;
		cursor: pointer;
	}
</style>
