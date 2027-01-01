<script lang="ts">
	import { onDestroy } from 'svelte'
	// @ts-ignore - no bundled three type declarations (project-wide)
	import * as THREE from 'three'
	import { T, useTask, useThrelte } from '@threlte/core'
	// @ts-ignore - the Text typing re-exports a const enum that clashes with verbatimModuleSyntax
	import { Text } from '@threlte/extras'
	import { vrApprovePanelOpen, vrMenuHand, isVRMode } from '../../stores/sceneStore'
	import { pendingApprovals } from '../../stores/appStore'
	// 71 AS4: the collapsed failed-invite row reads here too (a line under the real request)
	import { failedInviteJoins } from '$lib/inviteStore'
	import { failedRowText } from '$lib/inviteLimits'
	// the detailed-recording ask rides this card when no join waits (a leaf store)
	import { perfWatch } from '$lib/perfWatchStore.js'
	import { noteShown } from '$lib/vr/cardArm.js'
	import { vrHovered, vrApproveGroup, controllerIndexFor } from '$lib/vr/vrControls'
	import { applyWindowPose } from '$lib/vr/vrWindowPoses'
	import { menuPoseFromController } from '$lib/vr/vrRadialMenu'

	// VR peer-approval panel (211): while presenting, a pending connection request
	// pops a controller-anchored card showing the requester's id + Approve / Deny
	// (ray + trigger). Mirrors the desktop Toasts approval card; the buttons route
	// through the shared approvePeer/denyPeer path. Meshes are named vrapprove-*
	// for the vrControls raycast; the card follows the menu hand.

	const { renderer } = useThrelte()

	const WIDTH = 0.34
	const HEIGHT = 0.14

	let group: any = $state(null)
	let first = $derived(($pendingApprovals as any[])[0])
	let count = $derived(($pendingApprovals as any[]).length)
	let perfAsk = $derived(first ? null : (($perfWatch as any).asks[0] ?? null))
	// only in VR — desktop surfaces the same request through the Toasts card
	let show = $derived($isVRMode && (!!first || !!perfAsk))

	// this component is the single writer of the panel gate + group (vrControls
	// reads them for the raycast / hover loop / window-grab registry)
	$effect(() => {
		vrApprovePanelOpen.set(show)
		vrApproveGroup.set(show ? group : null)
	})
	// the sender times its own ask: yes counts only once THIS ask has been on the card for the wait
	$effect(() => noteShown(!show ? null : first ? 'join:' + first.peerId : perfAsk ? 'perf:' + perfAsk.peerId : null))
	onDestroy(() => noteShown(null))

	const shortId = (id: string) => (id && id.length > 18 ? id.slice(0, 17) + '…' : id || '')

	const controllerPosition = new THREE.Vector3()
	const controllerQuaternion = new THREE.Quaternion()
	const LIFT = new THREE.Vector3(0, 0.2, 0)

	useTask(() => {
		if (!group || !show || !renderer.xr.isPresenting) return
		const session = renderer.xr.getSession()
		if (!session) return
		const index = controllerIndexFor($vrMenuHand) // 194/210: by handedness, reorder-safe
		if (index < 0) return
		const controller = renderer.xr.getController(index)
		controller.getWorldPosition(controllerPosition)
		controller.getWorldQuaternion(controllerQuaternion)
		const pose = menuPoseFromController(THREE, controllerPosition, controllerQuaternion)
		pose.position.add(LIFT.clone().applyQuaternion(controllerQuaternion))
		applyWindowPose(group, 'approve', pose)
	})
</script>
<!-- tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var()) -->

{#if show}
	<T.Group bind:ref={group} name="vr-approve-panel">
		<!-- backdrop -->
		<T.Mesh position={[0, 0, -0.004]}>
			<T.PlaneGeometry args={[WIDTH + 0.02, HEIGHT + 0.02]} />
			<T.MeshBasicMaterial color="#11151c" transparent forceSinglePass opacity={0.92} side={THREE.DoubleSide} />
		</T.Mesh>
		<Text
			text={perfAsk ? 'Detailed performance recording' : 'Connection request'}
			color="#e8ecf2"
			fontSize={0.012}
			anchorX="center"
			anchorY="middle"
			position={[0, HEIGHT / 2 - 0.02, 0.002]}
		/>
		<Text
			text={perfAsk ? perfAsk.name + ' asks to record this headset in detail (browser and graphics names, a little slower)' : shortId(first?.peerId)}
			color="#9aa4b2"
			fontSize={0.0095}
			anchorX="center"
			anchorY="middle"
			maxWidth={WIDTH - 0.03}
			position={[0, HEIGHT / 2 - 0.045, 0.002]}
		/>
		{#if count > 1}
			<Text
				text={`+${count - 1} more waiting`}
				color="#6b7280"
				fontSize={0.007}
				anchorX="center"
				anchorY="middle"
				position={[0, HEIGHT / 2 - 0.064, 0.002]}
			/>
		{/if}

		{#if !perfAsk && $failedInviteJoins.count > 0}
			<Text
				text={failedRowText($failedInviteJoins.count) + ($failedInviteJoins.pausedUntil > Date.now() ? ' · invite joins paused' : '')}
				color="#d9a441"
				fontSize={0.0065}
				anchorX="center"
				anchorY="middle"
				maxWidth={WIDTH - 0.03}
				position={[0, HEIGHT / 2 - 0.078, 0.002]}
			/>
		{/if}

		<!-- Approve -->
		<T.Mesh name="vrapprove-yes" position={[-WIDTH / 4, -HEIGHT / 2 + 0.03, 0]}>
			<T.PlaneGeometry args={[WIDTH / 2 - 0.03, 0.036]} />
			<T.MeshBasicMaterial color={$vrHovered === 'approve:yes' ? '#2f9e57' : '#227a43'} side={THREE.DoubleSide} />
		</T.Mesh>
		<Text text={perfAsk ? '✓ Allow' : '✓ Approve'} color="#ffffff" fontSize={0.0095} anchorX="center" anchorY="middle"
			position={[-WIDTH / 4, -HEIGHT / 2 + 0.03, 0.002]} />

		<!-- Deny -->
		<T.Mesh name="vrapprove-no" position={[WIDTH / 4, -HEIGHT / 2 + 0.03, 0]}>
			<T.PlaneGeometry args={[WIDTH / 2 - 0.03, 0.036]} />
			<T.MeshBasicMaterial color={$vrHovered === 'approve:no' ? '#c8443a' : '#963029'} side={THREE.DoubleSide} />
		</T.Mesh>
		<Text text={perfAsk ? '✕ Decline' : '✕ Deny'} color="#ffffff" fontSize={0.0095} anchorX="center" anchorY="middle"
			position={[WIDTH / 4, -HEIGHT / 2 + 0.03, 0.002]} />
	</T.Group>
{/if}
<!-- tokens-ok-end -->
