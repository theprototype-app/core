<script>
	// Roadmap 67 P1/P3/P4/P5 — THE AGENT PANELS on a person's screen: one floating tool window per panel an
	// agent opened for them (agentPanels.js holds them; agentPanelCore.js validated every spec). Mounted by
	// App.svelte only while a panel is up, so a session without agent panels loads none of this.
	//
	// The window is the module-toolbox shell (ui/ToolboxWindow: header drag, the width grip, focus stacking,
	// the ≤640px bottom sheet a swipe closes); the controls are the kit's (Slider, Toggle, ThemedSelect,
	// Button, the tp-field inputs). Text is TEXT: nothing here renders HTML from a spec.
	//
	// The header says whose panel it is ("Panel by Claude on my-laptop"). The owner can Share it with the
	// editors; anyone holding a copy can Save it as a .tppanel in the Explorer; Close closes this copy (the
	// owner's close closes the panel for the agent). A panel whose agent is gone stays up READ-ONLY with
	// "Waiting for <agent>" until that agent — or one declaring the same tool — takes it back.
	import { untrack } from 'svelte';
	import ToolboxWindow from '../ui/ToolboxWindow.svelte';
	import Icon from '../ui/Icon.svelte';
	import Button from '../ui/Button.svelte';
	// native range / select / switch (global .ap-* CSS), not Slider / ThemedSelect / Toggle: importing those from this
	// lazy chunk split them out of the Settings chunks into build files of their own (+5 over the 900 ceiling)
	import {
		agentPanels,
		changeControl,
		pressControl,
		closeAgentPanel,
		closeAllAgentPanels,
		shareAgentPanel,
		saveAgentPanel,
		canUse,
		isOwner,
		focusedPanel
	} from '$lib/agentPanels.js';
	import { ownershipLabel } from '$lib/agentPanelCore.js';
	// static: the VR board rides this lazy chunk (a further import() would be a build file of its own)
	import { mountAgentPanelsVR } from '$lib/agentPanelsVR.js';
	import { isLocked, isVRMode } from '../../stores/sceneStore';
	import { saveTppanelText } from '$lib/agentPanels.js';
	// 67 S1/S2/S4/S5: the SCENE's own panels (person-authored, saved in the scene) share this window and its controls
	import { scenePanels, openScenePanels, scenePanelsListOpen, scenePanelsMine, scenePanelsChangedBy, isScenePanelMine, isScenePanelMade } from '$lib/scenePanels.js';
	import { scenePanelHash, SCENE_PANELS_MAX, TPPANEL_EXT } from '$lib/agentPanelCore.js';
	import {
		scenePanelEvent,
		canEditPanels,
		newScenePanel,
		deleteScenePanel,
		allowScenePanels,
		createDrawnPanels,
		ALLOW_DRAWN_MS,
		importScenePanel,
		pinScenePanel,
		scenePanelFile,
		saveScenePanelEdit,
		runNotes,
		onRunNote
	} from '$lib/scenePanelRun.js';
	import { normalizeScenePanel, PANEL_ICONS } from '$lib/agentPanelCore.js';
	// S7 first-use tip: tips.js's own list ('tipsDismissed', so Settings > Reset tips brings it back), read and
	// written here through safeStorage: importing tips.js into this lazy chunk splits 4 build files
	import { safeStorage } from '$lib/safeStorage';
	const TIP_SCENE_PANELS = 'scene-panels-first-use'; // = tips.js TIP_SCENE_PANELS (unit scenePanels keeps them equal)
	const dismissedNow = () => {
		try {
			const v = JSON.parse(safeStorage.getItem('tipsDismissed') ?? '[]');
			return Array.isArray(v) ? v : [];
		} catch {
			return [];
		}
	};
	let panelsTipOn = $state(!dismissedNow().includes(TIP_SCENE_PANELS));
	/** @param {string} id */
	function dismissTip(id) {
		panelsTipOn = false;
		const now = dismissedNow();
		if (!now.includes(id)) safeStorage.setItem('tipsDismissed', JSON.stringify([...now, id]));
	}
	/** New panel or the Tree tool example, the person's own (retires the first-use tip) @param {'starter' | 'tree'} kind */
	function makePanel(kind) {
		if (newScenePanel(kind)) dismissTip(TIP_SCENE_PANELS);
	}

	// P1 VR: in a headset the same panels are a board in front of the person (agentPanelsVR.js)
	$effect(() => {
		if (!$isVRMode) return;
		let off = /** @type {null | (() => void)} */ (null);
		let gone = false;
		Promise.resolve().then(() => {
			if (!gone) off = mountAgentPanelsVR();
		});
		return () => {
			gone = true;
			off?.();
		};
	});

	// ---- scene panels (67) -----------------------------------------------------------------------------
	/** the run notes, redrawn on change (the words live in scenePanelRun.js) */
	let notesTick = $state(0);
	$effect(() => onRunNote(() => notesTick++));
	const noteOf = (/** @type {string} */ id) => (notesTick >= 0 ? runNotes.get(id) ?? null : null);
	/** "Not now" on a held panel: the row folds away until the person presses a disabled control (R4 C2) @type {Record<string, boolean>} */
	let notNow = $state({});
	let listNotNow = $state(false);
	/** a panel that could run here and then changed from elsewhere: id -> the hash it had (R2 "changed" line) @type {Record<string, string>} */
	let wasMine = $state({});
	/** @type {Record<string, string>} */
	let changedBy = $state({});
	$effect(() => {
		const mine = $scenePanelsMine;
		const list = $scenePanels.list;
		const who = $scenePanelsChangedBy;
		// reads its own output untracked: it runs on the stores only (a tracked read of wasMine would loop)
		const next = { ...untrack(() => wasMine) };
		const by = { ...untrack(() => changedBy) };
		for (const p of list) {
			const h = scenePanelHash(p);
			if (isScenePanelMine(p, mine)) {
				next[p.id] = h;
				delete by[p.id];
			} else if (next[p.id] && next[p.id] !== h && !(p.id in by)) by[p.id] = who || 'someone else';
		}
		wasMine = next;
		changedBy = by;
	});
	const sceneOpen = $derived($openScenePanels.map((id) => $scenePanels.list.find((p) => p.id === id)).filter(Boolean));
	const heldCount = $derived($scenePanels.list.filter((p) => p.script.trim() && !isScenePanelMine(p, $scenePanelsMine)).length);
	const closeScenePanel = (/** @type {string} */ id) => openScenePanels.update((o) => o.filter((x) => x !== id));
	const openScenePanel = (/** @type {string} */ id) => openScenePanels.update((o) => [...o.filter((x) => x !== id), id]);
	async function saveScenePanel(/** @type {string} */ id) {
		const f = scenePanelFile(id);
		if (f) await saveTppanelText(f.name, f.text);
	}
	/** Import a .tppanel from this device @param {Event} e */
	async function importFile(e) {
		const input = /** @type {HTMLInputElement} */ (e.currentTarget);
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const r = importScenePanel(await file.text());
		if ('error' in r) importError = String(r.error);
		else {
			importError = '';
			openScenePanel(r.panel.id);
		}
	}
	let importError = $state('');
	/** @type {HTMLInputElement | undefined} */
	let fileInput = $state();

	// ---- S3 Edit panel: the layout (a control list with order and properties) and the script side by side, with a
	// live preview drawn by the same renderer. Save = this person's own edit here (R1a), one undo step.
	/** @typedef {{id: string, title: string, icon: string, size: any, tabs: any[], script: string, sel: number[] | null, error: string}} PanelDraft */
	/** the draft being edited @type {PanelDraft | null} */
	let editing = $state(/** @type {PanelDraft | null} */ (null));
	const EDIT_TYPES = /** @type {const} */ (['slider', 'number', 'select', 'toggle', 'colour', 'button', 'status', 'text']);
	/** what each control type lets the editor set (other fields stay as they are) @type {Record<string, string[]>} */
	const EDIT_FIELDS = {
		slider: ['min', 'max', 'step', 'value', 'unit'],
		number: ['min', 'max', 'step', 'value', 'unit'],
		select: ['options', 'value'],
		toggle: [],
		colour: ['value'],
		text: ['value', 'placeholder'],
		textarea: ['value', 'placeholder'],
		button: ['variant'],
		status: ['text']
	};
	const NUM_FIELDS = new Set(['min', 'max', 'step']);
	/** @param {any} sp */
	function startEdit(sp) {
		editing = { id: sp.id, title: sp.spec.title, icon: sp.spec.icon, size: { ...sp.spec.size }, tabs: JSON.parse(JSON.stringify(sp.spec.tabs)), script: sp.script, sel: null, error: '' };
		editedFrom = draftKey(editing);
	}
	/** the draft as it was opened: Save stays off until the person changed something (a Save is their own edit) */
	let editedFrom = $state('');
	/** @param {PanelDraft} d */
	const draftKey = (d) => JSON.stringify([d.title, d.icon, d.tabs, d.script]);
	/** the draft as a spec (the shape the normalizer reads) @param {PanelDraft} d */
	const draftSpec = (d) => ({ title: d.title, icon: d.icon, size: d.size, tabs: d.tabs });
	const editPanel = $derived(editing ? $scenePanels.list.find((p) => p.id === editing?.id) ?? null : null);
	/** the preview: the draft normalized exactly as Save will (a refusal shows its words instead) */
	const editPreview = $derived(editing ? normalizeScenePanel({ id: editing.id, spec: draftSpec(editing), script: editing.script, values: editPanel?.values }) : null);
	/** @param {number[]} at tab, section, control */
	const ctlAt = (at) => editing?.tabs[at[0]]?.sections[at[1]]?.controls[at[2]];
	/** @param {number[]} at @param {number} by -1 up, +1 down (inside its section) */
	function moveCtl(at, by) {
		if (!editing) return;
		const list = editing.tabs[at[0]].sections[at[1]].controls;
		const to = at[2] + by;
		if (to < 0 || to >= list.length) return;
		const [c] = list.splice(at[2], 1);
		list.splice(to, 0, c);
		if (editing.sel && editing.sel.join() === at.join()) editing.sel = [at[0], at[1], to];
	}
	/** @param {number[]} at */
	function removeCtl(at) {
		if (!editing) return;
		editing.tabs[at[0]].sections[at[1]].controls.splice(at[2], 1);
		editing.sel = null;
	}
	/** a new control at the end of the last section @param {string} type */
	function addCtl(type) {
		if (!editing) return;
		const taken = new Set(editing.tabs.flatMap((t) => t.sections.flatMap((/** @type {any} */ x) => x.controls.map((/** @type {any} */ c) => c.id))));
		let n = 1;
		while (taken.has(type + n)) n++;
		const id = type + n;
		/** @type {Record<string, any>} */
		const fresh = {
			slider: { min: 0, max: 10, step: 1, value: 5 },
			number: { value: 0 },
			select: { options: ['One', 'Two'], value: 'One' },
			toggle: { value: false },
			colour: { value: '#4488ff' }, // tokens-ok: a colour control's default value is data
			button: { variant: 'secondary' },
			status: { text: 'Ready' },
			text: { value: '' }
		};
		const label = type === 'button' ? 'Run' : type === 'status' ? '' : type.charAt(0).toUpperCase() + type.slice(1);
		const t = editing.tabs.at(-1);
		const sec = t.sections.at(-1);
		sec.controls.push({ type, id, label, ...fresh[type] });
		editing.sel = [editing.tabs.length - 1, t.sections.length - 1, sec.controls.length - 1];
	}
	/** a property typed in the editor @param {string} field @param {string} raw */
	function setField(field, raw) {
		const c = editing?.sel ? ctlAt(editing.sel) : null;
		if (!c) return;
		if (field === 'options') c.options = raw.split(',').map((x) => x.trim()).filter(Boolean);
		else if (NUM_FIELDS.has(field) || (field === 'value' && (c.type === 'slider' || c.type === 'number'))) c[field] = raw === '' ? undefined : Number(raw);
		else c[field] = raw;
	}
	/** the text a field shows @param {any} c @param {string} field */
	const fieldText = (c, field) => (field === 'options' ? (c.options ?? []).map((/** @type {any} */ o) => (typeof o === 'string' ? o : o.label ?? o.value)).join(', ') : c[field] ?? '');
	function saveEdit() {
		if (!editing) return;
		const r = saveScenePanelEdit(editing.id, { spec: draftSpec(editing), script: editing.script });
		if ('error' in r) editing.error = r.error;
		else {
			editing = null;
			dismissTip(TIP_SCENE_PANELS);
		}
	}

	/** which tab each panel shows @type {Record<string, string>} */
	let tabOf = $state({});
	/** a window's DOM-safe id prefix @param {string} key */
	const domId = (key) => 'ap-' + key.replace(/[^A-Za-z0-9_-]/g, '_');
	/** @param {any} c */
	const fmt = (c) => (/** @type {number} */ v) => {
		const digits = c.step && c.step < 1 ? Math.min(4, Math.max(0, Math.ceil(-Math.log10(c.step)))) : 0;
		return Number(v).toFixed(digits) + (c.unit ? ' ' + c.unit : '');
	};
	const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

	/** a sprite-sheet preview steps through its frames (a still first frame with reduced motion) @param {HTMLElement} node @param {any} c */
	function frames(node, c) {
		let frame = 0;
		/** @type {any} */
		let timer = null;
		const paint = (/** @type {any} */ cc) => {
			const f = cc?.frames;
			if (!f) {
				node.style.backgroundImage = '';
				return;
			}
			const total = f.cols * f.rows;
			const i = frame % total;
			const x = f.cols > 1 ? ((i % f.cols) / (f.cols - 1)) * 100 : 0;
			const y = f.rows > 1 ? (Math.floor(i / f.cols) / (f.rows - 1)) * 100 : 0;
			node.style.backgroundImage = cc.src ? 'url("' + cc.src + '")' : '';
			node.style.backgroundSize = f.cols * 100 + '% ' + f.rows * 100 + '%';
			node.style.backgroundPosition = x + '% ' + y + '%';
		};
		const start = (/** @type {any} */ cc) => {
			clearInterval(timer);
			paint(cc);
			if (cc?.frames && !reduced) timer = setInterval(() => {
				frame++;
				paint(cc);
			}, 1000 / cc.frames.fps);
		};
		start(c);
		return {
			update: (/** @type {any} */ next) => start(next),
			destroy: () => clearInterval(timer)
		};
	}

	// Allow trusts what has been DRAWN for a moment, not what the scene holds at the press (scenePanelRun.createDrawnPanels)
	const drawn = createDrawnPanels();
	// counts up when a drawn panel has been on screen long enough: the Allow buttons are off until then
	let drawnTick = $state(0);
	$effect(() => {
		drawn.see($scenePanels.list);
		const t = setTimeout(() => drawnTick++, ALLOW_DRAWN_MS + 30);
		return () => clearTimeout(t);
	});
	const drawnReady = (/** @type {string} */ id, /** @type {number} */ _tick) => drawn.shown([id]).length > 0;
</script>

{#snippet panelBody(/** @type {any} */ spec, /** @type {any} */ values, /** @type {string} */ key, /** @type {boolean} */ usable, /** @type {(id: string, v: any) => void} */ change, /** @type {(id: string) => void} */ press, /** @type {boolean} */ noText)}
	{@const tabs = spec.tabs}
	{@const tab = tabs.find((/** @type {any} */ t) => t.id === tabOf[key]) ?? tabs[0]}
	{@const base = domId(key)}
	{#if tabs.length > 1}
		<div class="ap-tabs" role="tablist" aria-label={spec.title + ' tabs'}>
			{#each tabs as t (t.id)}
				<button
					role="tab"
					id={base + '-tab-' + t.id}
					aria-selected={t.id === tab.id}
					aria-controls={base + '-pane'}
					tabindex={t.id === tab.id ? 0 : -1}
					class="ap-tab"
					class:ap-tab-on={t.id === tab.id}
					onclick={() => (tabOf = { ...tabOf, [key]: t.id })}>{t.title}</button
				>
			{/each}
		</div>
	{/if}
	<div id={base + '-pane'} role={tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 1 ? base + '-tab-' + tab.id : undefined}>
		{#each tab.sections as s, si (si)}
			<section class="ap-section" aria-label={s.title || undefined}>
				{#if s.title}<h3 class="ap-section-title">{s.title}</h3>{/if}
				{#each s.controls as c (c.id)}
					{@const cid = base + '-' + c.id}
					{@const off = !usable || c.disabled}
					{@const helpId = c.help ? cid + '-help' : undefined}
					<div class="ap-row ap-{c.type}" data-control={c.id}>
						{#if c.type === 'slider'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<span class="ap-range-row">
								<input
									id={cid}
									class="ap-range"
									type="range"
									min={c.min}
									max={c.max}
									step={c.step}
									value={values[c.id]}
									disabled={off}
									aria-describedby={helpId}
									aria-valuetext={fmt(c)(values[c.id])}
									oninput={(e) => change(c.id, parseFloat(e.currentTarget.value))}
								/>
								<output class="ap-range-val" for={cid}>{fmt(c)(values[c.id])}</output>
							</span>
						{:else if c.type === 'number'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<input
								id={cid}
								class="tp-field ap-input"
								type="number"
								min={c.min}
								max={c.max}
								step={c.step ?? 'any'}
								value={values[c.id]}
								disabled={off}
								aria-describedby={helpId}
								oninput={(e) => {
									const n = parseFloat(e.currentTarget.value);
									if (Number.isFinite(n)) change(c.id, n);
								}}
							/>
						{:else if c.type === 'select'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<select id={cid} class="tp-field ap-input ap-select" value={values[c.id]} disabled={off} aria-describedby={helpId} onchange={(e) => change(c.id, e.currentTarget.value)}>
								{#each c.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
							</select>
						{:else if c.type === 'toggle'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<input id={cid} class="ap-switch" type="checkbox" role="switch" checked={!!values[c.id]} disabled={off} aria-describedby={helpId} onchange={(e) => change(c.id, e.currentTarget.checked)} />
						{:else if c.type === 'colour'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<input id={cid} class="ap-colour" type="color" value={values[c.id]} disabled={off} aria-describedby={helpId} oninput={(e) => change(c.id, e.currentTarget.value)} />
						{:else if noText && (c.type === 'text' || c.type === 'textarea')}
						<span class="ap-label">{c.label}</span>
						<span class="ap-help" data-text-off>Text boxes are off in panels from someone else.</span>
					{:else if c.type === 'text'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<input
								id={cid}
								class="tp-field ap-input"
								type="text"
								autocomplete="off"
								maxlength={c.maxLength}
								placeholder={c.placeholder}
								value={values[c.id]}
								disabled={off}
								aria-describedby={helpId}
								oninput={(e) => change(c.id, e.currentTarget.value)}
							/>
						{:else if c.type === 'textarea'}
							<label class="ap-label" for={cid}>{c.label}</label>
							<textarea
								id={cid}
								class="tp-field ap-textarea"
								rows={c.rows}
								maxlength={c.maxLength}
								placeholder={c.placeholder}
								value={values[c.id]}
								disabled={off}
								aria-describedby={helpId}
								oninput={(e) => change(c.id, e.currentTarget.value)}
							></textarea>
						{:else if c.type === 'button'}
							<Button id={cid} variant={c.variant === 'primary' ? 'primary' : 'secondary'} size="sm" full disabled={off} aria-describedby={helpId} onclick={() => press(c.id)}>{c.label}</Button>
						{:else if c.type === 'image'}
							{#if c.label}<span class="ap-label">{c.label}</span>{/if}
							{#if c.src}
								{#if c.frames}
									<div class="ap-sheet" class:ap-pixel={c.pixelated} role="img" aria-label={c.alt} use:frames={c}></div>
								{:else}
									<img class="ap-image" class:ap-pixel={c.pixelated} src={c.src} alt={c.alt} />
								{/if}
							{:else}
								<div class="ap-image-empty" role="img" aria-label={c.alt || 'no image yet'}>No image yet</div>
							{/if}
						{:else if c.type === 'files'}
							{#if c.label}<span class="ap-label">{c.label}</span>{/if}
							<ul class="ap-files">
								{#each c.items as f, fi (fi)}
									<li><Icon name="file-text" size={16} aria-hidden="true" /> {f.name}</li>
								{/each}
							</ul>
						{:else if c.type === 'progress'}
							<span class="ap-label" id={cid + '-l'}>{c.label}</span>
							<div
								class="ap-progress"
								role="progressbar"
								aria-labelledby={cid + '-l'}
								aria-valuemin={c.value === null ? undefined : 0}
								aria-valuemax={c.value === null ? undefined : 100}
								aria-valuenow={c.value === null ? undefined : Math.round(c.value * 100)}
								aria-valuetext={c.text || undefined}
							>
								<div class="ap-progress-bar" class:ap-indeterminate={c.value === null} style:width={c.value === null ? '40%' : Math.round(c.value * 100) + '%'}></div>
							</div>
							{#if c.text}<span class="ap-help">{c.text}</span>{/if}
						{:else if c.type === 'status'}
							<p class="ap-status ap-tone-{c.tone}" role="status">{#if c.label}<strong>{c.label}: </strong>{/if}{c.text}</p>
						{:else if c.type === 'table'}
							<table class="ap-table">
								{#if c.label}<caption>{c.label}</caption>{/if}
								<thead><tr>{#each c.columns as h, hi (hi)}<th scope="col">{h}</th>{/each}</tr></thead>
								<tbody>
									{#each c.rows as r, ri (ri)}<tr>{#each r as cell, ci (ci)}<td>{cell}</td>{/each}</tr>{/each}
								</tbody>
							</table>
						{/if}
						{#if c.help}<span class="ap-help" id={helpId}>{c.help}</span>{/if}
					</div>
				{/each}
			</section>
		{/each}
	</div>
{/snippet}

{#each $agentPanels as p, index (p.key)}
	{@const usable = canUse(p)}
	{@const owner = isOwner(p)}
	{@const base = domId(p.key)}
	{#if !$isLocked}
		<ToolboxWindow
			id={base}
			title={p.spec.title}
			label={p.spec.title + ' — ' + ownershipLabel(p)}
			key={'agentPanel:' + (p.spec.toolId || p.spec.title)}
			width={p.spec.size.w}
			minW={240}
			defaultRect={{ right: 16 + index * 24, top: 90 + index * 24 }}
			onclose={() => closeAgentPanel(p.key)}
		>
			{#snippet actions()}
				{#if owner && p.live}
					<button
						class="tbx-hbtn ap-share"
						title={p.shared ? 'Stop sharing with editors' : 'Share with editors'}
						aria-label={p.shared ? 'Stop sharing ' + p.spec.title + ' with editors' : 'Share ' + p.spec.title + ' with editors'}
						aria-pressed={p.shared}
						onclick={() => shareAgentPanel(p.key, !p.shared)}><Icon name="users" size={16} aria-hidden="true" /></button
					>
				{/if}
				<button class="tbx-hbtn ap-save" title="Save as .tppanel" aria-label={'Save ' + p.spec.title + ' as a .tppanel file'} onclick={() => saveAgentPanel(p.key)}
					><Icon name="save" size={16} aria-hidden="true" /></button
				>
				<button class="tbx-hbtn ap-close" title="Close" aria-label={'Close ' + p.spec.title} onclick={() => closeAgentPanel(p.key)}
					><Icon name="x" size={16} aria-hidden="true" /></button
				>
			{/snippet}
			{#snippet status()}
				<span class="ap-owner" data-agent-panel-owner>{ownershipLabel(p)}</span>
				{#if !p.live}
					<span class="ap-wait" role="status">{p.error ? p.error : 'Waiting for ' + (p.waiting || p.agentName) + '…'}</span>
				{:else if p.shared}
					<span class="ap-shared">Shared with editors</span>
				{/if}
				<button class="ap-closeall" onclick={closeAllAgentPanels}>Close all agent panels</button>
			{/snippet}
			<div
				class="ap-body"
				data-agent-panel={p.key}
				data-live={p.live ? '1' : '0'}
				onpointerdown={() => focusedPanel.set(p.key)}
				role="presentation"
			>
				{@render panelBody(p.spec, p.values, p.key, usable, (id, v) => changeControl(p.key, id, v), (id) => pressControl(p.key, id), false)}
			</div>
		</ToolboxWindow>
	{/if}
{/each}

{#if !$isLocked}
	{#each sceneOpen as sp, index (sp.id)}
		{@const mine = isScenePanelMine(sp, $scenePanelsMine)}
		{@const held = !!sp.script.trim() && !mine}
		{@const usable = $canEditPanels && !held}
		{@const key = 'scene-' + sp.id}
		{@const n = noteOf(sp.id)}
		<ToolboxWindow
			id={domId(key)}
			title={sp.spec.title}
			label={sp.spec.title + ', scene panel'}
			key={'scenePanel:' + sp.id}
			width={sp.spec.size.w}
			minW={240}
			defaultRect={{ left: 16 + index * 24, top: 110 + index * 24 }}
			onclose={() => closeScenePanel(sp.id)}
		>
			{#snippet actions()}
				{#if $canEditPanels && isScenePanelMade(sp, $scenePanelsMine)}
					<button
						class="tbx-hbtn sp-pin"
						title={sp.pinned ? 'Unpin from toolbar' : 'Pin to toolbar'}
						aria-label={(sp.pinned ? 'Unpin ' : 'Pin ') + sp.spec.title + (sp.pinned ? ' from the toolbar' : ' to the toolbar')}
						aria-pressed={!!sp.pinned}
						onclick={() => pinScenePanel(sp.id, !sp.pinned)}><Icon name="pin" size={16} aria-hidden="true" /></button
					>
				{/if}
				{#if $canEditPanels}
					<button class="tbx-hbtn sp-edit" title="Edit panel" aria-label={'Edit ' + sp.spec.title} data-edit-panel onclick={() => startEdit(sp)}><Icon name="pencil" size={16} aria-hidden="true" /></button>
				{/if}
				{#if $canEditPanels}
					<button class="tbx-hbtn sp-save" title="Save as .tppanel" aria-label={'Save ' + sp.spec.title + ' as a .tppanel file'} onclick={() => saveScenePanel(sp.id)}
						><Icon name="save" size={16} aria-hidden="true" /></button
					>
				{/if}
				<button class="tbx-hbtn sp-close" title="Close" aria-label={'Close ' + sp.spec.title} onclick={() => closeScenePanel(sp.id)}><Icon name="x" size={16} aria-hidden="true" /></button>
			{/snippet}
			{#snippet status()}
				<!-- R6: the app's own mark, outside the spec's area -->
				<span class="ap-owner sp-mark" data-scene-panel-mark>Scene panel{#if !mine && sp.script.trim()}<span class="sp-from">From this scene, not from theprototype.app</span>{/if}</span>
				{#if !$canEditPanels}<span class="ap-wait">View only</span>{/if}
			{/snippet}
			<div class="ap-body" data-scene-panel={sp.id} data-held={held ? '1' : '0'} role="presentation" onpointerdown={() => held && notNow[sp.id] && (notNow = { ...notNow, [sp.id]: false })}>
				{#if held && $canEditPanels && !notNow[sp.id]}
					<div class="sp-held" role="group" aria-label="Scripts are off">
						{#if changedBy[sp.id]}
							<p class="ap-status ap-tone-warn" data-changed>This panel was changed by {changedBy[sp.id]}. Its scripts are off again.</p>
						{:else}
							<p class="ap-status ap-tone-warn">Scripts are off. This panel came from someone else.</p>
						{/if}
						<p class="ap-help">Allow lets this panel's buttons change the scene as you. You can undo each press.</p>
						<span class="sp-held-btns">
							<Button size="sm" variant="primary" data-allow disabled={!drawnReady(sp.id, drawnTick)} onclick={() => allowScenePanels([sp.id], drawn.shown([sp.id]))}>Allow</Button>
							<Button size="sm" variant="secondary" data-not-now onclick={() => (notNow = { ...notNow, [sp.id]: true })}>Not now</Button>
						</span>
					</div>
				{/if}
				{@render panelBody(
					sp.spec,
					sp.values,
					key,
					usable,
					(id, v) => void scenePanelEvent(sp.id, { control: id, kind: 'change', value: v }),
					(id) => void scenePanelEvent(sp.id, { control: id, kind: 'press' }),
					!isScenePanelMade(sp, $scenePanelsMine)
				)}
				{#if n}<p class="ap-status ap-tone-{n.tone}" role="status" data-run-note>{n.text}</p>{/if}
			</div>
		</ToolboxWindow>
	{/each}

	{#if editing && $canEditPanels}
		{@const d = editing}
		{@const sel = d.sel ? ctlAt(d.sel) : null}
		<ToolboxWindow id="scene-panel-editor" title={'Edit panel: ' + d.title} label="Edit panel" key="scenePanelEditor" width={680} minW={320} defaultRect={{ left: 340, top: 90 }} onclose={() => (editing = null)}>
			{#snippet actions()}
				<button class="tbx-hbtn" title="Close" aria-label="Close Edit panel without saving" onclick={() => (editing = null)}><Icon name="x" size={16} aria-hidden="true" /></button>
			{/snippet}
			<div class="ap-body sp-editor" data-scene-panel-editor={d.id}>
				{#if !editPanel}<p class="ap-status ap-tone-warn" role="status">This panel is no longer in the scene.</p>{/if}
				<div class="sp-ed-cols">
					<div class="sp-ed-layout">
						<label class="ap-label" for="sp-ed-title">Title</label>
						<input id="sp-ed-title" class="tp-field ap-input" maxlength="60" value={d.title} oninput={(e) => (d.title = e.currentTarget.value)} data-ed-title />
						<label class="ap-label" for="sp-ed-icon">Icon</label>
						<select id="sp-ed-icon" class="tp-field ap-input ap-select" value={d.icon} onchange={(e) => (d.icon = e.currentTarget.value)}><!-- kit-ok: this lazy chunk cannot import ThemedSelect (it splits build files) -->
							{#each [...PANEL_ICONS] as ic (ic)}<option value={ic}>{ic}</option>{/each}
						</select>
						<h3 class="ap-section-title">Controls</h3>
						<ul class="sp-ed-list" aria-label="Controls, top to bottom">
							{#each d.tabs as t, ti (ti)}
								{#each t.sections as sec, si (si)}
									{#if d.tabs.length > 1 || t.sections.length > 1}<li class="ap-help">{[t.title, sec.title].filter(Boolean).join(': ') || 'Section ' + (si + 1)}</li>{/if}
									{#each sec.controls as c, ci (c.id + ':' + ci)}
										{@const at = [ti, si, ci]}
										<li class="sp-ed-row" class:sp-ed-sel={d.sel?.join() === at.join()} data-ed-control={c.id}>
											<button class="sp-open" aria-pressed={d.sel?.join() === at.join()} onclick={() => (d.sel = at)}>{c.label || c.text || c.id} <span class="ap-help">{c.type}</span></button>
											<button class="tbx-hbtn" title="Move up" aria-label={'Move ' + (c.label || c.id) + ' up'} disabled={ci === 0} onclick={() => moveCtl(at, -1)}><Icon name="chevron-up" size={16} aria-hidden="true" /></button>
											<button class="tbx-hbtn" title="Move down" aria-label={'Move ' + (c.label || c.id) + ' down'} disabled={ci === sec.controls.length - 1} data-ed-down onclick={() => moveCtl(at, 1)}><Icon name="chevron-down" size={16} aria-hidden="true" /></button>
											<button class="tbx-hbtn" title="Remove" aria-label={'Remove ' + (c.label || c.id)} onclick={() => removeCtl(at)}><Icon name="trash-2" size={16} aria-hidden="true" /></button>
										</li>
									{/each}
								{/each}
							{/each}
						</ul>
						<span class="sp-held-btns sp-ed-add" role="group" aria-label="Add a control">
							{#each EDIT_TYPES as ty (ty)}<Button size="sm" variant="secondary" data-ed-add={ty} onclick={() => addCtl(ty)}>{ty === 'colour' ? 'Colour' : ty.charAt(0).toUpperCase() + ty.slice(1)}</Button>{/each}
						</span>
						{#if sel}
							<div class="sp-ed-props" role="group" aria-label={'Properties of ' + (sel.label || sel.id)} data-ed-props={sel.id}>
								<label class="ap-label" for="sp-ed-id">Id</label>
								<input id="sp-ed-id" class="tp-field ap-input" value={sel.id} oninput={(e) => (sel.id = e.currentTarget.value)} data-ed-field="id" />
								{#if sel.type !== 'status'}
									<label class="ap-label" for="sp-ed-label">Label</label>
									<input id="sp-ed-label" class="tp-field ap-input" value={sel.label ?? ''} oninput={(e) => (sel.label = e.currentTarget.value)} data-ed-field="label" />
								{/if}
								{#each EDIT_FIELDS[sel.type] ?? [] as f (f)}
									<label class="ap-label" for={'sp-ed-' + f}>{f === 'options' ? 'Options (comma between)' : f === 'variant' ? 'Style (primary or secondary)' : f.charAt(0).toUpperCase() + f.slice(1)}</label>
									<input
										id={'sp-ed-' + f}
										class="tp-field ap-input"
										type={sel.type === 'colour' && f === 'value' ? 'color' : NUM_FIELDS.has(f) || (f === 'value' && (sel.type === 'slider' || sel.type === 'number')) ? 'number' : 'text'}
										value={fieldText(sel, f)}
										oninput={(e) => setField(f, e.currentTarget.value)}
										data-ed-field={f}
									/>
								{/each}
								<label class="ap-label" for="sp-ed-help">Help</label>
								<input id="sp-ed-help" class="tp-field ap-input" value={sel.help ?? ''} oninput={(e) => (sel.help = e.currentTarget.value)} data-ed-field="help" />
							</div>
						{/if}
					</div>
					<div class="sp-ed-code">
						<label class="ap-label" for="sp-ed-script">Script (runs on a press or a change, as you)</label>
						<textarea id="sp-ed-script" class="tp-field ap-textarea sp-ed-script" rows="14" spellcheck="false" value={d.script} oninput={(e) => (d.script = e.currentTarget.value)} data-ed-script></textarea>
						<p class="ap-help">event.control, event.kind; values; scene.find, selected, create, copy, move, remove; panel.set, status, log; rand(). One undo step per press.</p>
						<h3 class="ap-section-title">Preview</h3>
						<div class="sp-ed-preview" data-ed-preview>
							{#if editPreview?.ok}
								{@render panelBody(editPreview.panel.spec, editPreview.panel.values, 'edit-' + d.id, false, () => {}, () => {}, false)}
							{:else if editPreview}
								<p class="ap-status ap-tone-error" role="status" data-ed-refused>{editPreview.error}</p>
							{/if}
						</div>
					</div>
				</div>
				{#if d.error}<p class="ap-status ap-tone-error" role="status" data-ed-error>{d.error}</p>{/if}
				<span class="sp-held-btns">
					<Button size="sm" variant="primary" disabled={!editPreview?.ok || !editPanel || draftKey(d) === editedFrom} data-ed-save onclick={saveEdit}>Save</Button>
					<Button size="sm" variant="secondary" onclick={() => (editing = null)}>Cancel</Button>
				</span>
			</div>
		</ToolboxWindow>
	{/if}

	{#if $scenePanelsListOpen}
		<ToolboxWindow id="scene-panels-list" title="Scene panels" label="Scene panels" key="scenePanelsList" width={300} minW={240} defaultRect={{ left: 16, top: 90 }} keys="#logo-menu" onclose={() => scenePanelsListOpen.set(false)}>
			{#snippet actions()}
				<button class="tbx-hbtn" title="Close" aria-label="Close Scene panels" onclick={() => scenePanelsListOpen.set(false)}><Icon name="x" size={16} aria-hidden="true" /></button>
			{/snippet}
			<div class="ap-body sp-list" data-scene-panels-list>
				{#if heldCount > 0 && $canEditPanels && !listNotNow}
					<div class="sp-held" role="group" aria-label="Scripts are off">
						<p class="ap-status ap-tone-warn">This scene has {heldCount} tool panel{heldCount === 1 ? '' : 's'} with code from someone else.</p>
						<p class="ap-help">Allow lets this panel's buttons change the scene as you. You can undo each press.</p>
						<span class="sp-held-btns">
							<Button size="sm" variant="primary" data-allow-all onclick={() => {
								const held = $scenePanels.list.filter((p) => p.script.trim() && !isScenePanelMine(p, $scenePanelsMine));
								allowScenePanels(held.map((p) => p.id), drawn.shown(held.map((p) => p.id)));
							}}>Allow all</Button>
							<Button size="sm" variant="secondary" onclick={() => (listNotNow = true)}>Choose</Button>
							<Button size="sm" variant="secondary" onclick={() => (listNotNow = true)}>Not now</Button>
						</span>
					</div>
				{/if}
				{#if panelsTipOn && $canEditPanels}
					<p class="ap-help" data-tip="scene-panels">Try the Tree tool example, then press the pencil on its window to change its controls and script.</p>
				{/if}
				{#if !$scenePanels.list.length}
					<p class="ap-help">This scene has no panels yet. A panel is a small tool window with sliders and buttons that change the scene. Try the Tree tool example, then Pin it to the toolbar from its window.</p>
				{/if}
				<ul class="sp-rows">
					{#each $scenePanels.list as sp (sp.id)}
						{@const isOpen = $openScenePanels.includes(sp.id)}
						{@const held = !!sp.script.trim() && !isScenePanelMine(sp, $scenePanelsMine)}
						<li class="sp-row" data-scene-panel-row={sp.id}>
							<button class="sp-open" aria-pressed={isOpen} onclick={() => (isOpen ? closeScenePanel(sp.id) : openScenePanel(sp.id))}>{sp.spec.title}</button>
							{#if held}<span class="ap-help">Scripts off</span>{/if}
							{#if held && $canEditPanels}
								<Button size="sm" variant="secondary" disabled={!drawnReady(sp.id, drawnTick)} onclick={() => allowScenePanels([sp.id], drawn.shown([sp.id]))}>Allow</Button>
							{/if}
							{#if $canEditPanels}
								<button class="tbx-hbtn" title="Edit panel" aria-label={'Edit ' + sp.spec.title} onclick={() => startEdit(sp)}><Icon name="pencil" size={16} aria-hidden="true" /></button>
							{/if}
							{#if $canEditPanels}
								<button class="tbx-hbtn" title="Delete" aria-label={'Delete ' + sp.spec.title} onclick={() => deleteScenePanel(sp.id)}><Icon name="trash-2" size={16} aria-hidden="true" /></button>
							{/if}
						</li>
					{/each}
				</ul>
				{#if $canEditPanels}
					<span class="sp-held-btns">
						<Button size="sm" variant="secondary" disabled={$scenePanels.list.length >= SCENE_PANELS_MAX} onclick={() => makePanel('starter')}>New panel</Button>
						<Button size="sm" variant="secondary" disabled={$scenePanels.list.length >= SCENE_PANELS_MAX} data-tree-example onclick={() => makePanel('tree')}>Tree tool example</Button>
						<Button size="sm" variant="secondary" onclick={() => fileInput?.click()}>Import {TPPANEL_EXT}</Button>
						<input bind:this={fileInput} type="file" accept={TPPANEL_EXT} hidden data-scene-panel-import onchange={importFile} />
					</span>
					{#if importError}<p class="ap-status ap-tone-error" role="status">{importError}</p>{/if}
				{/if}
			</div>
		</ToolboxWindow>
	{/if}
{/if}
