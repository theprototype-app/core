<script>
	// 206 A1: THE ANIMATIONS WINDOW: every movement one figure can do, moving on that figure, in one place. Pick a figure,
	// find a movement, try it (nothing in the scene changes), use it (everyone sees it, one undo). It replaces Apply clip
	// and Make four-legged clips. How it is laid out is animationsLayout.js alone; the engine is tpanim/movesRun.js.
	import { onDestroy, onMount, untrack } from 'svelte';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import Button from '../ui/Button.svelte';
	import Checkbox from '../ui/Checkbox.svelte';
	import EmptyState from '../ui/EmptyState.svelte';
	import SearchField from '../ui/SearchField.svelte';
	import Segmented from '../ui/Segmented.svelte';
	import ThemedSelect from '../ui/ThemedSelect.svelte';
	import { animationsRequest } from '$lib/characterUi.js';
	import { safeStorage } from '$lib/safeStorage.js';
	import { reducedMotion } from '$lib/motion.js';
	import { showToast } from '../../stores/appStore';
	import { objectsGroup } from '../../stores/sceneStore';
	import { FIGURE_LABEL, groupMoves, searchMoves } from '$lib/tpanim/movesCore.js';
	import { figuresInScene, movesFor, moveMaker, useMove } from '$lib/tpanim/movesRun.js';
	import { creatureCharacter } from '$lib/tpanim/characterTools.js';
	import { previewStage } from '$lib/tpanim/movePreview.js';
	import { layoutOf, LAYOUT_SWITCHES, STAGE_HEIGHT, TILE, WINDOW_WIDTH } from './animationsLayout.js';

	/** @typedef {import('$lib/tpanim/movesCore.js').Move} Move */
	const KEY = 'animations:layout';

	let open = $state(true);
	let ready = $state(false);
	/** the lists from the network are still on their way */
	let loading = $state(false);
	/** @type {import('$lib/tpanim/movesCore.js').Figure[]} */
	let figures = $state.raw([]);
	let figureId = $state('');
	/** @type {Move[]} */
	let moves = $state.raw([]);
	let offline = $state(false);
	let find = $state('');
	let chosenId = $state('');
	let busy = $state(false);
	let viewOpen = $state(false);
	let animal = $state('');
	let turn = $state(0);
	/** @type {Record<string, boolean>} other figures of the same kind that get it too */
	let also = $state({});
	/** @type {Record<string, string>} why a movement does not fit, by row */
	let unfit = $state({});
	let layout = $state(layoutOf(kept()));

	function kept() {
		try {
			return JSON.parse(safeStorage.getItem(KEY) ?? 'null');
		} catch {
			return null;
		}
	}
	/** @param {string} key @param {string} value */
	function setLayout(key, value) {
		layout = layoutOf({ ...layout, [key]: value });
		safeStorage.setItem(KEY, JSON.stringify(layout));
	}

	const figure = $derived(figures.find((f) => f.uuid === figureId) ?? null);
	const twins = $derived(figure ? figures.filter((f) => f.kind === figure.kind && f.uuid !== figure.uuid) : []);
	const groups = $derived(groupMoves(searchMoves(moves, find), layout.group));
	const chosen = $derived(moves.find((m) => m.id === chosenId) ?? null);
	const count = $derived(1 + twins.filter((t) => also[t.uuid]).length);

	// ---- the pictures ---------------------------------------------------------------------------
	/** @type {ReturnType<typeof previewStage> | null} */
	let stage = null;
	/** @type {ReturnType<typeof moveMaker> | null} */
	let maker = null;
	/** @type {HTMLCanvasElement | null} */
	let big = $state(null);
	/** the rows in view @type {Map<string, {canvas: HTMLCanvasElement, move: Move}>} */
	const inView = new Map();
	/** @type {Map<string, import('$lib/tpanim/movePreview.js').Picture>} */
	const pictures = new Map();
	/** @type {Map<string, import('three').AnimationClip>} */
	const clips = new Map();

	/** @param {string} key @param {HTMLCanvasElement} canvas @param {string} id @param {boolean} moving */
	function picture(key, canvas, id, moving) {
		const clip = clips.get(id) ?? null;
		let p = pictures.get(key);
		if (!p || p.canvas !== canvas) pictures.set(key, (p = { canvas, clip, moving }));
		if (p.clip !== clip || p.moving !== moving) p.drawn = false;
		p.clip = clip;
		p.moving = moving;
		return p;
	}
	function show() {
		if (!stage) return;
		const list = [];
		if (big && chosenId) {
			const p = picture('big', big, chosenId, true);
			if (p.turn !== turn) p.drawn = false;
			p.turn = turn;
			p.first = true;
			list.push(p);
		}
		for (const [id, v] of inView) list.push(picture(id, v.canvas, id, id === chosenId || (layout.play === 'all' && !$reducedMotion)));
		stage.show(list);
	}
	/** @param {Move} move */
	async function load(move) {
		const mine = maker;
		if (!mine || clips.has(move.id)) return show();
		const got = await mine.get(move);
		if (mine !== maker) return;
		if ('error' in got) unfit = { ...unfit, [move.id]: got.error };
		else clips.set(move.id, got.clip);
		show();
	}
	/** a row's canvas: its movement is made when it comes into view @param {HTMLCanvasElement} canvas @param {Move} move */
	function watched(canvas, move) {
		const eye = new IntersectionObserver(([e]) => {
			if (e.isIntersecting) {
				inView.set(move.id, { canvas, move });
				void load(move);
			} else {
				inView.delete(move.id);
				show();
			}
		});
		eye.observe(canvas);
		return {
			destroy() {
				eye.disconnect();
				if (inView.get(move.id)?.canvas === canvas) inView.delete(move.id);
				if (pictures.get(move.id)?.canvas === canvas) pictures.delete(move.id);
			}
		};
	}
	$effect(() => {
		void [chosenId, layout.play, big, turn, $reducedMotion];
		untrack(() => {
			if (chosen) void load(chosen);
			show();
		});
	});

	// ---- the figure -----------------------------------------------------------------------------
	let turnNo = 0;
	/** @param {string} [want] the source to choose, as JSON */
	async function readFigure(want) {
		const no = ++turnNo;
		stage?.dispose();
		stage = null;
		maker = null;
		clips.clear();
		pictures.clear();
		unfit = {};
		const f = figure;
		const root = f && $objectsGroup?.children.find((/** @type {any} */ c) => c.uuid === f.uuid);
		if (!f || !root) return void (moves = []);
		maker = moveMaker(f, animal || undefined);
		stage = previewStage(root);
		loading = true;
		const got = await movesFor(f, (now) => {
			moves = now;
			ready = true;
		});
		if (no !== turnNo) return;
		loading = false;
		moves = got.moves;
		offline = got.offline;
		const src = want && moves.find((m) => JSON.stringify(m.src) === want);
		if (src) chosenId = src.id;
		else if (!moves.some((m) => m.id === chosenId)) chosenId = layout.tap === 'try' ? (moves[0]?.id ?? '') : '';
		for (const v of inView.values()) if (moves.some((m) => m.id === v.move.id)) void load(v.move);
		if (chosen) void load(chosen);
	}

	onMount(async () => {
		const req = $animationsRequest ?? {};
		figures = figuresInScene();
		const from = req.src && 'uuid' in req.src ? req.src.uuid : '';
		const asked = (req.targets ?? []).filter((u) => figures.some((f) => f.uuid === u));
		// a clip to give away: the figure is another one than its own
		figureId = asked[0] ?? figures.find((f) => f.uuid !== from && f.kind === 'people')?.uuid ?? figures[0]?.uuid ?? '';
		also = Object.fromEntries(asked.slice(1).map((u) => [u, true]));
		await readFigure(req.src ? JSON.stringify(req.src) : undefined);
		ready = true;
	});
	onDestroy(() => {
		turnNo++;
		stage?.dispose();
		stage = null;
	});

	function close() {
		animationsRequest.set(null);
	}

	/** @param {Move} move */
	function press(move) {
		chosenId = move.id;
		if (layout.tap === 'use' && !unfit[move.id]) void use(move);
	}

	/** @param {Move | null} move */
	async function use(move) {
		if (!move || !figure || busy) return;
		busy = true;
		try {
			const to = [figure, ...twins.filter((t) => also[t.uuid])];
			const { applied, refused, states } = await useMove(to, move, { animal: animal || undefined });
			const nameOf = (/** @type {string} */ u) => to.find((f) => f.uuid === u)?.name ?? 'A figure';
			if (applied.length)
				showToast(
					states.length
						? '"' + move.label + '" is on ' + nameOf(states[0]) + '. Its Animation states choose what plays.'
						: applied.length === 1
							? nameOf(applied[0]) + ' plays "' + move.label + '"'
							: '"' + move.label + '" plays on ' + applied.length + ' figures'
				);
			for (const r of refused) showToast(nameOf(r.uuid) + ': not used. ' + r.why);
			if (applied.length && move.from !== 'own') {
				const got = await movesFor(figure);
				moves = got.moves;
				if (!moves.some((m) => m.id === chosenId)) chosenId = moves.find((m) => m.from === 'own' && m.label === move.label)?.id ?? '';
			}
		} finally {
			busy = false;
		}
	}

	/** every movement made for the body, tied together by speed */
	async function useAll() {
		if (!figure || busy) return;
		busy = true;
		try {
			const made = /** @type {any} */ (await creatureCharacter({ object: figure.uuid, animal: animal || undefined, reset: true }));
			showToast(made.error ?? figure.name + ' has ' + made.clips.length + ' movements like a ' + made.animal + ' and picks them by how fast it moves. Sit and howl are in Animation states.');
			if (!made.error) moves = (await movesFor(figure)).moves;
		} finally {
			busy = false;
		}
	}

	/** @param {PointerEvent} e */
	function drag(e) {
		const el = /** @type {HTMLElement} */ (e.currentTarget);
		el.setPointerCapture(e.pointerId);
		const from = turn + e.clientX / 90;
		const move = (/** @type {PointerEvent} */ m) => (turn = from - m.clientX / 90);
		const done = () => {
			el.removeEventListener('pointermove', move);
			el.removeEventListener('pointerup', done);
			el.removeEventListener('pointercancel', done);
		};
		el.addEventListener('pointermove', move);
		el.addEventListener('pointerup', done);
		el.addEventListener('pointercancel', done);
	}
</script>

<ModalDialog
	title="Animations"
	bind:open
	modal={false}
	onkeydown={(/** @type {KeyboardEvent} */ e) => {
		if (e.key === 'Escape') close();
	}}
	oncancel={close}
	outsideclose
	desktopWidth={WINDOW_WIDTH}
	id="animations-window"
>
	<div class="aw">
		{#if ready && !figure}
			<EmptyState icon="person-standing" title="No figure with a skeleton yet" description="Import a character or an animal with bones, or give one a skeleton. Its movements are then listed here." />
		{:else if figure}
			<div class="aw-top">
				<div class="aw-figure">
					<ThemedSelect
						id="animations-figure"
						items={figures.map((f) => ({ value: f.uuid, name: f.name + ' · ' + FIGURE_LABEL[f.kind] }))}
						bind:value={figureId}
						onchange={() => {
							also = {};
							void readFigure();
						}}
					/>
				</div>
				<div class="aw-find"><SearchField id="animations-find" placeholder="Find a movement" bind:value={find} /></div>
				<Button id="animations-view" variant="ghost" aria-expanded={viewOpen} onclick={() => (viewOpen = !viewOpen)}>View</Button>
			</div>
			{#if viewOpen}
				<div class="aw-view" id="animations-view-options">
					{#each LAYOUT_SWITCHES as s (s.key)}
						<div class="aw-switch">
							<span>{s.label}</span>
							<Segmented label={s.label} options={s.options.map(([value, label]) => ({ value, label }))} value={layout[s.key]} onchange={(/** @type {string} */ v) => setLayout(s.key, v)} />
						</div>
					{/each}
				</div>
			{/if}
			{#if figure.kind === 'four-legs'}
				<div class="aw-switch">
					<span>Moves like</span>
					<Segmented
						id="animations-animal"
						label="Moves like"
						options={[{ value: '', label: 'Its body says' }, { value: 'wolf', label: 'Wolf or dog' }, { value: 'cat', label: 'Cat' }]}
						value={animal}
						onchange={(/** @type {string} */ v) => {
							animal = v;
							void readFigure();
						}}
					/>
					<Button id="animations-all" size="sm" disabled={busy} onclick={useAll} title="All its movements at once, picked by how fast it moves (one undo)">Use all</Button>
				</div>
			{/if}
			{#if layout.tap === 'try' && chosen}
				<div class="aw-stage" style:height={STAGE_HEIGHT + 'px'}>
					<canvas bind:this={big} id="animations-stage" aria-label={chosen.label + ' on ' + figure.name} onpointerdown={drag}></canvas>
					{#if unfit[chosen.id]}<p class="aw-why" role="status">{unfit[chosen.id]}</p>{/if}
				</div>
			{/if}
			<div class="aw-list" id="animations-list">
				{#each groups as g (g.id)}
					<h3>{g.label} <span>{g.rows.length}</span></h3>
					<div class="aw-grid" style:--tile={TILE[layout.size] + 'px'}>
						{#each g.rows as m (figureId + animal + m.id)}
							<button type="button" class="aw-tile" class:chosen={m.id === chosenId} class:unfit={!!unfit[m.id]} data-move={m.id} aria-pressed={m.id === chosenId} title={unfit[m.id] ?? m.label + ' · ' + m.source} onclick={() => press(m)}>
								<canvas use:watched={m} aria-hidden="true"></canvas>
								<span class="aw-name">{m.label}</span>
								{#if unfit[m.id]}<span class="aw-no">Does not fit</span>{/if}
							</button>
						{/each}
					</div>
				{:else}
					{#if loading}<p class="aw-none">Loading the movements…</p>{:else if ready}<p class="aw-none" id="animations-none">{find ? 'No movement called "' + find + '".' : 'No movement for this figure yet. Drop a clip file (.tpanim) on it, or give it a skeleton for people or four legs.'}</p>{/if}
				{/each}
				{#if offline}<p class="aw-none">The Motion pack cannot be reached right now.</p>{/if}
			</div>
			{#if twins.length}
				<div class="aw-also" id="animations-also">
					<span>Also on</span>
					{#each twins as t (t.uuid)}
						<label data-uuid={t.uuid}><Checkbox checked={!!also[t.uuid]} label={t.name} onchange={(/** @type {boolean} */ v) => (also = { ...also, [t.uuid]: v })} /><span>{t.name}</span></label>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
	{#snippet footer()}
		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={close}>Close</Button>
			<Button id="animations-use" variant="primary" disabled={!chosen || busy || !!unfit[chosen?.id ?? '']} onclick={() => use(chosen)}>
				{count > 1 ? 'Use on ' + count : 'Use'}
			</Button>
		</div>
	{/snippet}
</ModalDialog>

<style>
	.aw { display: flex; flex-direction: column; gap: 8px; font-size: var(--fs-body); }
	.aw-top { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.aw-figure, .aw-find { flex: 1 1 110px; min-width: 0; }
	.aw-view { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--border); border-radius: var(--radius-input); }
	.aw-switch { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.aw-switch > span { min-width: 76px; color: var(--text-muted); }
	.aw-stage { position: sticky; top: 0; z-index: 1; border: 1px solid var(--border); border-radius: var(--radius-input); background: var(--surface-2); }
	.aw-stage canvas { width: 100%; height: 100%; display: block; cursor: grab; touch-action: pan-y; }
	.aw-why { position: absolute; inset: auto 8px 8px; margin: 0; color: var(--text); }
	.aw-list h3 { margin: 6px 0 4px; font-size: var(--fs-badge); font-weight: 600; color: var(--text-muted); }
	.aw-list h3 span { color: var(--text-faint); font-weight: 400; }
	.aw-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--tile), 1fr)); gap: 6px; }
	.aw-tile { display: flex; flex-direction: column; min-width: 0; padding: 0 0 4px; text-align: center; color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-input); overflow: hidden; cursor: pointer; }
	.aw-tile canvas { width: 100%; aspect-ratio: 1; display: block; }
	.aw-tile.chosen { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
	.aw-tile.unfit { opacity: 0.55; }
	.aw-name { padding: 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-badge); }
	.aw-no { font-size: var(--fs-badge); color: var(--text-faint); }
	.aw-none { margin: 8px 0; color: var(--text-muted); }
	.aw-also { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; color: var(--text-muted); }
	.aw-also label { display: flex; gap: 6px; align-items: center; cursor: pointer; color: var(--text); }
</style>
