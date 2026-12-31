<script lang="ts">
	import { T, useTask, useThrelte } from '@threlte/core'
	// @ts-ignore - Text typing clashes with verbatimModuleSyntax
	import { Text } from '@threlte/extras'
	import * as THREE from 'three'
	import { onDestroy } from 'svelte'
	import { speakingPeers } from '$lib/voiceChat'
	import { liveLines, liveCaptionsShown, consentingSpeakers } from '$lib/liveCaptions'
	import { resolveAvatar, hatAnchorY, usesPhotoCard } from '$lib/avatarModel'
	import { peerHands } from '../../stores/sceneStore'
	import { RiggedAvatar, lookOf } from '$lib/avatars/riggedAvatar'
	import { avatarIkPeers, avatarInstances, peersAsClassic } from '$lib/avatars/avatarState'
	import { feetBelowHead } from '$lib/avatars/catalog'
	import { DizzyFx } from '$lib/avatars/dizzy'
	import { nearFadeAlpha, fadeAvatar } from '$lib/nearAvatars'
	import { standIn, dropStandIn } from '$lib/playViewSeam'

	// Builds a peer's character from their replicated avatar config (userdata
	// slot 5: { character, head, outfit, body, hat, face, shape, showLabel }).
	// 36-avatars: a RIGGED body (KayKit CC0 characters) stands under the head and
	// walks/idles from the camera stream, arms reaching for the VR hands; the
	// pre-36 floating head stays as the "Classic" choice. Photo avatars (129)
	// render as a camera-facing square CARD; the name label floats above the head.
	// The root group keeps the peer id (moveCamera poses it from the `camera`
	// stream); the rigged body is its SIBLING because a body must stand upright.
	export let user: any[]
	/** the customise panel's self-preview: a fixed pose instead of a camera stream */
	export let preview: { position: number[]; yaw: number; feet?: number | null; alpha?: number; snap?: boolean; seenFrom?: number[] | null } | null = null
	/** the id `auto` hashes (the preview shows what PEERS will see for your real id) */
	export let lookId: string = ''

	const { camera, renderer, scene } = useThrelte()
	$: config = resolveAvatar(user[5])
	// the local "show everyone as classic heads" switch never applies to your own preview
	// a gliding player is drawn as the scene's own bird (flight/bird.js): no body of its own meanwhile
	let asBird = false
	$: look = asBird || ($peersAsClassic && !preview) ? null : lookOf(config, lookId || user[0], user[2] || '')
	$: photoCard = usesPhotoCard(config, user[2])

	let avatar: RiggedAvatar | null = null
	$: syncAvatar(look)
	function syncAvatar(l: any) {
		if (!l) {
			if (avatar) dropAvatar()
			return
		}
		if (!avatar) {
			// joiner-avatar-precompile: link its programs (plain + faded) before its first frame; warm.js is lazy.
			// joiner-avatar-delay: loaded now, and it notes the main pass's target while the avatar loads, so the
			// warm need not wait for a frame; the warm is capped at AVATAR_WARM_MS of wall time from `since`
			const W = import('$lib/render/warm.js')
			W.then((w) => w.primeTarget(scene), () => {})
			avatar = new RiggedAvatar(user[0], l, { onIk: (sides) => setIk(sides), warm: (o, since) => W.then((w) => w.warmAvatar(renderer, o, camera.current, scene, fadeAvatar, since)) })
			avatarInstances.set(user[0], avatar)
		} else avatar.setLook(l)
	}
	function dropAvatar() {
		avatar?.dispose()
		avatarInstances.delete(user[0])
		avatar = null
		setIk(null)
	}
	function setIk(sides: { left: boolean; right: boolean } | null) {
		avatarIkPeers.update((m) => {
			const next = { ...m }
			if (sides && (sides.left || sides.right)) next[user[0]] = sides
			else delete next[user[0]]
			return next
		})
	}
	onDestroy(() => {
		dropStandIn(user[0])
		if (avatar) dropAvatar()
	})

	// fix-agenttest 3: ONE texture per photo URL. This block re-runs on every roster update (`user` is a
	// fresh row each time), and it used to load a new texture each time and never dispose the last
	let faceTexture: any = null
	let faceUrl = ''
	$: setFacePhoto(!look && config.face === 'image' && user[2] ? user[2] : '')
	function setFacePhoto(url: string) {
		if (url === faceUrl) return
		faceUrl = url
		faceTexture?.dispose()
		faceTexture = null
		if (!url) return
		new THREE.TextureLoader().load(url, (texture) => {
			// a newer photo (or none) replaced this one while it loaded
			if (faceUrl !== url) return texture.dispose()
			texture.colorSpace = THREE.SRGBColorSpace
			faceTexture = texture
		})
	}
	onDestroy(() => {
		faceUrl = ''
		faceTexture?.dispose()
	})

	// 37 R22: the classic floating head's knocked-off idle — the same stars + star eyes as the rigged
	// body, swaying an INNER group (the root is posed by every camera message, so it cannot carry it)
	const classicDizzy = new DizzyFx()
	let swayGroup: any = null
	const CLASSIC_FACE: Record<string, { z: number; y: number }> = {
		sphere: { z: 0.6, y: 0.1 },
		box: { z: 0.52, y: 0.1 },
		capsule: { z: 0.47, y: 0.12 },
		cone: { z: 0.33, y: 0 }
	}
	const classicEyes = [new THREE.Vector3(), new THREE.Vector3()]
	const photoEyes = [new THREE.Vector3(-0.18, 0.12, 0.02), new THREE.Vector3(0.18, 0.12, 0.02)]
	const classicHead = new THREE.Matrix4()
	const classicCardFrame = new THREE.Matrix4()
	const classicTurn = new THREE.Quaternion()
	const classicRoll = new THREE.Quaternion()
	const classicPos = new THREE.Vector3()
	const viewerLocal = new THREE.Vector3()
	const zAxis = new THREE.Vector3(0, 0, 1)
	const yAxis = new THREE.Vector3(0, 1, 0)
	onDestroy(() => classicDizzy.dispose())
	function tickClassicDizzy(dt: number) {
		if (!root) return
		if (classicDizzy.mesh.parent !== root) root.add(classicDizzy.mesh)
		const on = !look && !preview && !!root.userData?.knocked
		if (classicDizzy.step(on, dt) <= 0) {
			if (swayGroup) {
				swayGroup.position.set(0, 0, 0)
				swayGroup.rotation.set(0, 0, 0)
			}
			return
		}
		const sw = classicDizzy.sway()
		if (swayGroup) {
			swayGroup.position.set(sw.x, sw.y, 0)
			swayGroup.rotation.set(0, 0, sw.roll)
		}
		// the head's frame: the camera looks down -Z, so turn it to face out of +Z like a rigged head
		classicTurn.setFromAxisAngle(yAxis, Math.PI).multiply(classicRoll.setFromAxisAngle(zAxis, -sw.roll))
		classicHead.compose(classicPos.set(sw.x, sw.y, 0), classicTurn, new THREE.Vector3(1, 1, 1))
		const f = CLASSIC_FACE[config.shape] ?? CLASSIC_FACE.sphere
		classicEyes[0].set(-0.2, f.y, f.z)
		classicEyes[1].set(0.2, f.y, f.z)
		root.updateMatrixWorld()
		const vl = root.worldToLocal(viewerLocal.copy(viewer))
		if (photoCard && card && swayGroup) {
			// the card lives in the sway group: its frame in the root's is sway * card
			swayGroup.updateMatrix()
			card.updateMatrix()
			classicCardFrame.multiplyMatrices(swayGroup.matrix, card.matrix)
			classicDizzy.pose(classicHead, { ring: 0.62, lift: 0.72, size: 0.09 }, photoEyes, vl, classicCardFrame)
		} else classicDizzy.pose(classicHead, { ring: 0.62, lift: 0.72, size: 0.09 }, classicEyes, vl)
	}

	// the photo card + the label billboard toward the viewer each frame; the rigged body updates
	let root: any = null
	let card: any = null
	let labelGroup: any = null
	// 77 C3: this speaker's live caption line (only while they allow captions) + the CC marker
	let captionGroup: any = null
	$: caption = $liveCaptionsShown ? ($liveLines.find((l) => l.speaker === user[0])?.text ?? '') : ''
	// your own body in a third person / side / top view carries no name: the name is for the others
	$: named = config.showLabel && user[0] !== 'self-view'
	$: labelText = (user[1] || user[0]) + ($consentingSpeakers.includes(user[0]) ? '  CC' : '')
	const viewer = new THREE.Vector3()
	const headAt = new THREE.Vector3()
	let nearAlpha = 1
	useTask((delta) => {
		const cam: any = camera.current
		if (!cam) return
		cam.getWorldPosition(viewer)
		// the third person / side / top camera is only in place during the draw: face where it draws from, not the eye
		if (preview?.seenFrom) viewer.fromArray(preview.seenFrom)
		if (preview && root) {
			root.position.set(preview.position[0], preview.position[1], preview.position[2])
			root.rotation.set(0, preview.yaw, 0, 'YXZ')
			// 92-input GC4: the third-person self body stands on the walker's floor and never trails the camera
			if (preview.feet !== undefined) root.userData.feet = preview.feet ?? undefined
			if (avatar) avatar.snap = !!preview.snap
		}
		if (root) asBird = user[0] !== 'avatar-preview' && standIn(user[0], root, !!preview, Math.min(delta, 0.1), (preview?.alpha ?? 1) > 0.4)
		if (card) card.lookAt(viewer)
		if (labelGroup) labelGroup.lookAt(viewer)
		if (captionGroup) captionGroup.lookAt(viewer)
		if (avatar && root) avatar.update(Math.min(delta, 0.1), performance.now() / 1000, root, preview ? null : $peerHands[user[0]], viewer)
		tickClassicDizzy(Math.min(delta, 0.1))
		// 78 PL32: an avatar standing in (or right in front of) THIS screen's camera fades out
		// 92-input GC4: the self body fades as a wall pulls the camera into it (the view measured the distance)
		if (preview?.alpha !== undefined && root && (preview.alpha < 1 || nearAlpha < 1)) {
			fadeAvatar([root, avatar?.object], preview.alpha)
			nearAlpha = preview.alpha
		}
		if (!preview && root) {
			const alpha = nearFadeAlpha(root.getWorldPosition(headAt).distanceTo(viewer))
			if (alpha < 1 || nearAlpha < 1) {
				fadeAvatar([root, avatar?.object], alpha)
				nearAlpha = alpha
				root.userData.nearFade = alpha
			}
		}
	})
</script>
<!-- tokens-ok-begin: three.js material / troika Text colours of a peer avatar in the 3D view (meshes cannot read CSS var()) -->

<T.Group bind:ref={root} position={[0, 1000, 0]} name={user[0]}>
	{#if !look}
		<!-- name label ABOVE the head (129): hi-res, camera-facing, toggleable -->
		{#if named && !(asBird && preview)}
			<T.Group bind:ref={labelGroup} position={[0, 1.05, 0]} name={`${user[0]}-label`}>
				<!-- fix-late-joiners: the glyph SDFs in troika's worker, not on a main-thread WebGL context the first
				     name tag of a join creates (measured 1.9 s at CPU x4 inside the join) -->
				<Text
					gpuAccelerateSDF={false}
					color="#ffffff"
					outlineColor="#0b0e14"
					outlineWidth={0.02}
					fontSize={0.26}
					anchorX="center"
					anchorY="middle"
					text={labelText}
				/>
			</T.Group>
		{/if}

		{#if caption}
			<!-- 77 C3: a classic floating head has no body — the line hangs UNDER the head -->
			<T.Group bind:ref={captionGroup} position={[0, -0.85, 0]} name={`${user[0]}-caption`}>
				<Text color="#ffffff" outlineColor="#0b0e14" outlineWidth={0.018} fontSize={0.16} maxWidth={2.6} textAlign="center" anchorX="center" anchorY="top" text={caption} />
			</T.Group>
		{/if}

		<!-- 37 R22: the head's knocked-off sway rides this inner group -->
		<T.Group bind:ref={swayGroup} visible={!asBird}>
		{#if photoCard && faceTexture}
			<!-- 129: a camera-facing square card carries the photo (no sphere) -->
			<T.Mesh bind:ref={card} name={`${user[0]}-face-card`}>
				<T.PlaneGeometry args={[1.1, 1.1]} />
				<T.MeshBasicMaterial map={faceTexture} transparent side={THREE.DoubleSide} />
			</T.Mesh>
		{:else}
			<!-- head shape (unlit so avatars show in unlit scenes) -->
			<T.Mesh castShadow name={`${user[0]}-body`}>
				{#if config.shape === 'box'}
					<T.BoxGeometry args={[1.0, 1.0, 1.0]} />
				{:else if config.shape === 'capsule'}
					<T.CapsuleGeometry args={[0.45, 0.7, 6, 12]} />
				{:else if config.shape === 'cone'}
					<T.ConeGeometry args={[0.62, 1.2, 20]} />
				{:else}
					<T.SphereGeometry args={[0.59, 16, 12]} />
				{/if}
				<T.MeshBasicMaterial color={config.body} />
			</T.Mesh>
		{/if}

		<!-- speaking indicator -->
		{#if $speakingPeers.includes(user[0])}
			<T.Mesh rotation.x={-Math.PI / 2} position.y={-0.55} name={`${user[0]}-speaking`}>
				<T.RingGeometry args={[0.62, 0.78, 24]} />
				<T.MeshBasicMaterial color="#22c55e" side={THREE.DoubleSide} />
			</T.Mesh>
		{/if}

		<!-- hat: seated on top of the current shape (129 per-shape anchor) -->
		{#if config.hat !== 'none'}
			<T.Group position={[0, hatAnchorY(config.shape), 0]} name={`${user[0]}-hat`}>
				{#if config.hat === 'cap'}
					<T.Mesh position={[0, 0.45, 0]}>
						<T.SphereGeometry args={[0.36, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
						<T.MeshBasicMaterial color="#2d5c9e" />
					</T.Mesh>
					<T.Mesh position={[0, 0.47, -0.35]} rotation={[-0.15, 0, 0]}>
						<T.BoxGeometry args={[0.42, 0.04, 0.35]} />
						<T.MeshBasicMaterial color="#2d5c9e" />
					</T.Mesh>
				{:else if config.hat === 'tophat'}
					<T.Mesh position={[0, 0.78, 0]}>
						<T.CylinderGeometry args={[0.26, 0.26, 0.45]} />
						<T.MeshBasicMaterial color="#1c1c1c" />
					</T.Mesh>
					<T.Mesh position={[0, 0.56, 0]}>
						<T.CylinderGeometry args={[0.45, 0.45, 0.05]} />
						<T.MeshBasicMaterial color="#1c1c1c" />
					</T.Mesh>
				{:else if config.hat === 'crown'}
					<T.Mesh position={[0, 0.6, 0]}>
						<T.CylinderGeometry args={[0.3, 0.34, 0.22, 8, 1, true]} />
						<T.MeshBasicMaterial color="#d4af37" side={THREE.DoubleSide} />
					</T.Mesh>
					{#each [0, 1, 2, 3, 4, 5] as spike}
						<T.Mesh
							position={[Math.cos((spike * Math.PI) / 3) * 0.29, 0.76, Math.sin((spike * Math.PI) / 3) * 0.29]}
						>
							<T.ConeGeometry args={[0.05, 0.14, 4]} />
							<T.MeshBasicMaterial color="#d4af37" />
						</T.Mesh>
					{/each}
				{/if}
			</T.Group>
		{/if}
		</T.Group>
	{/if}
</T.Group>

{#if avatar}
	<!-- 36: the rigged body (a sibling of the head group: upright, yaw-only, feet at its origin) -->
	<T is={avatar.object}>
		{#if named}
			<T.Group bind:ref={labelGroup} position={[0, feetBelowHead() + 0.95, 0]} name={`${user[0]}-label`}>
				<Text
					gpuAccelerateSDF={false}
					color="#ffffff"
					outlineColor="#0b0e14"
					outlineWidth={0.02}
					fontSize={0.22}
					anchorX="center"
					anchorY="middle"
					text={labelText}
				/>
			</T.Group>
		{/if}
		{#if caption}
			<!-- 77 C3: a rigged body's line sits ABOVE the name label -->
			<T.Group bind:ref={captionGroup} position={[0, feetBelowHead() + (named ? 1.15 : 0.95), 0]} name={`${user[0]}-caption`}>
				<Text color="#ffffff" outlineColor="#0b0e14" outlineWidth={0.016} fontSize={0.14} maxWidth={2.4} textAlign="center" anchorX="center" anchorY="bottom" text={caption} />
			</T.Group>
		{/if}
		{#if $speakingPeers.includes(user[0])}
			<T.Mesh rotation.x={-Math.PI / 2} position.y={0.03} name={`${user[0]}-speaking`}>
				<T.RingGeometry args={[0.42, 0.55, 24]} />
				<T.MeshBasicMaterial color="#22c55e" side={THREE.DoubleSide} />
			</T.Mesh>
		{/if}
	</T>
{/if}
<!-- tokens-ok-end -->
