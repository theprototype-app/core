<script lang="ts">
	// THE TABLET, a menu style (menuTablet.js says what stands where; this file draws it). It shows the same list
	// as the round menu (menuList.js): the pages at the side, the quick jobs on top, the shown page's items as large
	// buttons. Every button is a `vrmenu-<id>` part, so the laser, the stick, the press rule and the tour find it
	// exactly as they find a sector of the ring.
	import * as THREE from 'three'
	import { onDestroy } from 'svelte'
	import { T, useTask, useThrelte } from '@threlte/core'
	import { Text } from '@threlte/extras'
	import { vrMenuOpen, vrMenuHand, vrTransformMode, showGrid, vrPassthrough, vrSnapAngle, selectedObject, selectedObjects } from '../../stores/sceneStore'
	import { snapEnabled } from '$lib/snapping'
	import { drawMode } from '$lib/drawMode'
	import { vrMicMode, micActive } from '$lib/voiceChat'
	import { environment } from '$lib/environment'
	import { simulating, remoteSimulating } from '$lib/physics'
	import { vrHovered, vrMenuGroup, vrChatUnread, controllerIndexFor } from '$lib/vr/vrControls'
	import { applyWindowPose } from '$lib/vr/vrWindowPoses'
	import { drawAsOne } from '$lib/vr/panelDraw'
	import { activeRing, ringVersion, handMenuPose, vrMenuPressed, radialTourId, registerVRMenuEntry, unregisterVRMenuEntry } from '$lib/vr/vrRadialMenu'
	import { menuStickIds } from '$lib/vr/menuRegistry.js'
	import { menuPage } from '$lib/vr/menuList.js'
	import { TABLET as B, TABLET_MORE, tabletLayout, tabletPart, tabletWords, tabletLabel } from '$lib/vr/menuTablet.js'
	import { shapeOutline, boxOutline } from '$lib/vr/menuShapes.js'
	import { OWN_STYLES, buttonLook } from '$lib/vr/menuStyles.js'
	import { myStyleActive, moduleStyles } from '$lib/vr/myStyleState.js'
	import { vrModuleStyle } from '$lib/vr/prefs.js'
	import { vrIconTexture } from '$lib/vr/icons.js'
	import { vrSettingsVersion } from '$lib/vr/settingsSchema.js'

	const { renderer } = useThrelte()
	const LIFT = 0.16 // metres over the ring's place: the tablet stands above the hand, clear of the controller

	let group: any
	$: vrMenuGroup.set($vrMenuOpen ? group : null)

	// "More": the next part of a page that has more items than the tablet has places
	registerVRMenuEntry({ id: TABLET_MORE, group: 'tablet', label: 'More', icon: 'layers', action: () => tabletPart.update((n) => n + 1) })
	let lastRing = ''
	$: if ($activeRing !== lastRing) (lastRing = $activeRing), tabletPart.set(0)

	// re-derive when the registry, the page, or any state an item shows changes (the same list the ring watches)
	$: lay = derive(
		$activeRing, !!$selectedObject?.uuid, $tabletPart, $ringVersion, $vrTransformMode, $snapEnabled, $showGrid, $drawMode, $vrMicMode, $micActive,
		$vrMenuHand, $vrPassthrough, $vrSnapAngle, $environment, $simulating, $remoteSimulating, $selectedObjects, $vrSettingsVersion, $vrMenuOpen
	)
	function derive(ring: string, hasSelection: boolean, part: number, ..._deps: any[]) {
		const l = tabletLayout(menuPage, ring, hasSelection, part)
		const G = l.gridBox
		return {
			...l,
			hasSelection,
			cells: l.grid.map((item, i) => ({ item, x: G.x + (i % G.cols) * G.stepX, y: G.y + Math.floor(i / G.cols) * G.stepY })),
			moreAt: l.more ? { x: G.x + (l.grid.length % G.cols) * G.stepX, y: G.y + Math.floor(l.grid.length / G.cols) * G.stepY } : null
		}
	}
	// the side's labels share one size: the one its longest label needs
	$: sideWords = Math.min(B.WORDS, ...lay.side.map((s) => tabletLabel(s.words, B.SIDE.w - 0.021, false).size))
	$: menuStickIds.set($vrMenuOpen ? { side: lay.side.map((s) => s.id), top: lay.top.map((t) => t.item.id), grid: lay.grid.map((i) => i.id), out: lay.out.id, more: lay.more, cols: lay.gridBox.cols, quick: lay.quick.map((i) => i.id) } : null)

	// press feedback: the pressed button flashes for a moment
	let flashId = ''
	let flashTimer: any = null
	const offPressed = vrMenuPressed.subscribe((p) => {
		if (!p?.id) return
		flashId = p.id
		clearTimeout(flashTimer)
		flashTimer = setTimeout(() => (flashId = ''), 180)
	})
	onDestroy(() => {
		offPressed()
		clearTimeout(flashTimer)
		menuStickIds.set(null)
		unregisterVRMenuEntry(TABLET_MORE, 'tablet')
	})

	// a button's place: the tablet's own corner is top left (x right, y down, metres); the group's middle is its centre
	const cx = (x: number, w: number) => x + w / 2 - B.W / 2
	const cy = (y: number, h: number) => B.H / 2 - (y + h / 2)
	function tourTag(id: string) {
		return (ref: any) => {
			if (ref) ref.userData.tour = radialTourId(id)
		}
	}
	// tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var())
	// the hovered id is a PARAMETER (legacy mode: a store read inside would not be tracked, see VRMenu.svelte)
	function plate(id: string, hovered: string | null, flash: string, o: { on?: boolean; off?: boolean; colour?: string | null; warn?: boolean }) {
		if (o.off) return '#232a36'
		if (flash === id) return '#ffd2bf'
		if (hovered === id) return '#ff4000'
		if (o.colour) return o.colour
		if (o.on) return '#2f81f7'
		return o.warn ? '#6b2b2e' : '#2c3544'
	}
	const words = (id: string, hovered: string | null, off?: boolean) => (off ? '#8b94a3' : hovered === id ? '#ffffff' : '#f2f5f9')
	// tokens-ok-end
	const WARN = new Set(['obj:delete'])
	// the style this drawer draws: the app's own tablet style, as data (menuStyles.js)
	// the person's own style file when one is chosen and good (myStyles.js), else the app's tablet
	$: fromModule = $vrModuleStyle ? $moduleStyles.find((s) => $vrModuleStyle === `mod:${s.moduleId}:${s.n}`)?.style : null
	$: STYLE = fromModule ?? (!$vrModuleStyle ? $myStyleActive?.style : null) ?? OWN_STYLES.tablet
	// a style's own outlines may change under one name: drop the plates cut for the last style
	let styleRev = 0
	$: styleRev = dropPlates(STYLE)

	// a button's plate in its shape (menuShapes.js): one geometry per shape and size, shared by every button that has it.
	// The laser hits these triangles, so the press area is the shape that is seen
	const plates = new Map<string, THREE.ShapeGeometry>()
	function plateOf(shape: string | null | undefined, w: number, h: number, _rev = 0) {
		const key = `${shape ?? 'rounded'}|${w}|${h}`
		let geo = plates.get(key)
		if (!geo) {
			const pts = shapeOutline(shape, w, h, STYLE.outlines).map(([x, y]) => new THREE.Vector2((x - 0.5) * w, (y - 0.5) * h))
			geo = new THREE.ShapeGeometry(new THREE.Shape(pts))
			plates.set(key, geo)
		}
		return geo
	}
	// the tablet's own plate: rounded corners, as tall as the page's buttons need; its top edge stays where it is
	let revs = 0
	function dropPlates(_style: unknown) {
		// only the buttons' plates: the tablet's own boxes do not change with the style and stay in use
		for (const [key, geo] of plates) {
			if (key.startsWith('box|')) continue
			geo.dispose()
			plates.delete(key)
		}
		return ++revs
	}
	function boxOf(w: number, h: number) {
		const key = `box|${w.toFixed(4)}|${h.toFixed(4)}`
		let geo = plates.get(key)
		if (!geo) {
			geo = new THREE.ShapeGeometry(new THREE.Shape(boxOutline(w, h, B.CORNER).map(([x, y]) => new THREE.Vector2((x - 0.5) * w, (y - 0.5) * h))))
			plates.set(key, geo)
		}
		return geo
	}
	// a shorter word where the usual one would have to shrink
	const SHORT: Record<string, string> = { 'set:mic': 'Mic' }
	onDestroy(() => plates.forEach((geo) => geo.dispose()))

	let openedAt = 0
	$: if (!$vrMenuOpen) openedAt = 0
	useTask(() => {
		if (!group || !$vrMenuOpen || !renderer.xr.isPresenting) return
		const pose = handMenuPose(renderer, controllerIndexFor($vrMenuHand), LIFT, 'menu')
		if (!pose) return
		if (!openedAt) openedAt = performance.now()
		const t = Math.min(1, (performance.now() - openedAt) / 120)
		applyWindowPose(group, 'menu', pose, 0.05 + 0.95 * (1 - (1 - t) * (1 - t)))
		drawAsOne(group)
	})
</script>
<!-- tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var()) -->

{#snippet button(id: string, label: string, icon: string | null, x: number, y: number, w: number, h: number, o: { on?: boolean; off?: boolean; colour?: string | null; warn?: boolean; nav?: boolean; value?: string; shape?: string | null; size?: number })}
	{@const k = (o.size ?? B.WORDS) / B.WORDS}
	{@const look = buttonLook(STYLE, { id, shape: o.shape, icon }, (name) => !!vrIconTexture(name))}
	<T.Mesh name={`vrmenu-${id}`} position={[cx(x, w), cy(y, h), $vrHovered === id ? 0.003 : 0.001]} geometry={plateOf(look.shape, w, h, styleRev)} oncreate={tourTag(id)}>
		<T.MeshBasicMaterial color={plate(id, $vrHovered, flashId, o)} transparent forceSinglePass opacity={0.96} side={THREE.DoubleSide} />
	</T.Mesh>
	{#if look.icon && vrIconTexture(look.icon)}
		<T.Mesh name={`vricon-${id}`} position={[cx(x, w) - w / 2 + 0.01 * k, cy(y, h), 0.0045]}>
			<T.PlaneGeometry args={[0.012 * k, 0.012 * k]} />
			<T.MeshBasicMaterial map={vrIconTexture(look.icon)} color={words(id, $vrHovered, o.off)} transparent forceSinglePass depthWrite={false} side={THREE.DoubleSide} />
		</T.Mesh>
	{/if}
	{@const room = w - (look.icon ? 0.021 * k : 0.008)}
	{@const said = o.value && SHORT[id] ? SHORT[id] : label}
	{@const main = tabletLabel(o.nav ? said + '\u00a0›' : said, room, !!o.value, o.size)}
	{@const second = o.value ? tabletWords(o.value, room, 1, (o.size ?? B.WORDS) * 0.8) : null}
	{@const pair = !!second && 'oneLine' in main}
	{@const split = pair && second ? (second.size - main.size) * 0.55 : 0}
	<Text
		name={`vrwords-${id}`}
		text={main.text}
		color={words(id, $vrHovered, o.off)}
		fontSize={main.size}
		overflowWrap="break-word"
		maxWidth={room}
		textAlign="left"
		lineHeight={1.02}
		anchorX="left"
		anchorY={pair ? 'bottom' : o.value ? 'top' : 'middle'}
		position={[cx(x, w) - w / 2 + (look.icon ? 0.018 * k : 0.005), cy(y, h) + (pair ? split + 0.0004 : o.value ? h / 2 - 0.002 : 0), 0.004]}
	/>
	{#if second}
		<Text
			name={`vrwords-${id}-value`}
			text={second.text}
			color={$vrHovered === id || o.on ? '#ffffff' : '#b7c2d0'}
			fontSize={second.size}
			maxWidth={room}
			anchorX="left"
			whiteSpace="nowrap"
			anchorY={pair ? 'top' : 'bottom'}
			position={[cx(x, w) - w / 2 + (look.icon ? 0.018 * k : 0.005), cy(y, h) + (pair ? split - 0.0004 : -h / 2 + 0.002), 0.004]}
		/>
	{/if}
{/snippet}

{#if $vrMenuOpen}
	<T.Group bind:ref={group} name="vr-quick-menu" userData={{ menuStyle: 'tablet' }}>
		<T.Mesh name="vrtablet-edge" position={[0, cy(0, lay.height), -0.003]} geometry={boxOf(B.W + 0.003, lay.height + 0.003)}>
			<T.MeshBasicMaterial color="#465266" transparent forceSinglePass opacity={0.96} side={THREE.DoubleSide} />
		</T.Mesh>
		<T.Mesh name="vrtablet-plate" position={[0, cy(0, lay.height), -0.002]} geometry={boxOf(B.W, lay.height)}>
			<T.MeshBasicMaterial color="#141922" transparent forceSinglePass opacity={0.96} side={THREE.DoubleSide} />
		</T.Mesh>
		<T.Mesh name="vrtablet-side" position={[cx(0, B.SIDE_W), cy(0, lay.height), -0.001]} geometry={boxOf(B.SIDE_W, lay.height)}>
			<T.MeshBasicMaterial color="#0b0e13" transparent forceSinglePass opacity={0.96} side={THREE.DoubleSide} />
		</T.Mesh>
		{#each lay.side as s, i (s.id)}
			{@render button(s.id, s.words, s.icon, B.SIDE.x, B.SIDE.y + i * B.SIDE.step, B.SIDE.w, B.SIDE.h, { on: lay.sideOn === s.id, size: sideWords })}
		{/each}
		{#each lay.top as t, i (t.item.id)}
			{@render button(t.item.id, t.item.words, t.item.icon, lay.topAt[i].x, B.TOP.y, lay.topAt[i].w, B.TOP.h, { off: t.item.off || (t.needsSelection && !lay.hasSelection), warn: WARN.has(t.item.id), shape: t.item.shape })}
		{/each}
		{@render button(lay.out.id, lay.out.words, lay.out.icon, lay.topAt[lay.top.length].x, B.TOP.y, lay.topAt[lay.top.length].w, B.TOP.h, {})}
		<Text text={lay.title} color="#f2f5f9" fontSize={0.012} anchorX="left" anchorY="middle" position={[cx(B.GRID.x, 0) + 0.004, cy(B.TITLE_Y, 0), 0.004]} />
		{#each lay.cells as c (c.item.id)}
			{@render button(c.item.id, c.item.words, c.item.icon, c.x, c.y, lay.gridBox.w, lay.gridBox.h, { size: lay.gridBox.words, on: c.item.on, off: c.item.off, colour: c.item.colour, warn: WARN.has(c.item.id), nav: !!c.item.page, value: c.item.value, shape: c.item.shape })}
			{#if c.item.id === 'chat' && $vrChatUnread > 0}
				<T.Mesh name="vrmenu-chat-badge" position={[cx(c.x, lay.gridBox.w) + lay.gridBox.w / 2 - 0.008, cy(c.y, lay.gridBox.h) + lay.gridBox.h / 2 - 0.008, 0.005]}>
					<T.CircleGeometry args={[0.007, 20]} />
					<T.MeshBasicMaterial color="#e5484d" side={THREE.DoubleSide} />
				</T.Mesh>
			{/if}
		{/each}
		{#if lay.moreAt}
			{@render button(TABLET_MORE, 'More', 'layers', lay.moreAt.x, lay.moreAt.y, lay.gridBox.w, lay.gridBox.h, { size: lay.gridBox.words })}
		{/if}
		{#if lay.quick.length}
			<Text text={lay.quickTitle} color="#b7c2d0" fontSize={0.0105} anchorX="left" anchorY="middle" position={[cx(B.GRID.x, 0) + 0.004, cy(lay.quickY - (B.QUICK.y - B.QUICK.titleY), 0), 0.004]} />
			{#each lay.quick as q, n (q.id)}
				{@render button(q.id, q.words, q.icon, B.GRID.x + (n % B.GRID.cols) * B.GRID.stepX, lay.quickY + Math.floor(n / B.GRID.cols) * B.GRID.stepY, B.GRID.w, B.GRID.h, { on: q.on, off: q.off, colour: q.colour, value: q.value, shape: q.shape })}
			{/each}
		{/if}
	</T.Group>
{/if}
<!-- tokens-ok-end -->
