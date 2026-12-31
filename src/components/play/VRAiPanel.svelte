<script lang="ts">
	// @ts-ignore - no bundled three type declarations (project-wide)
	import * as THREE from 'three'
	import { onMount, onDestroy } from 'svelte'
	import { get } from 'svelte/store'
	import { T, useTask, useThrelte } from '@threlte/core'
	// @ts-ignore - the Text typing re-exports a const enum that clashes with verbatimModuleSyntax
	import { Text } from '@threlte/extras'
	import { vrAiPanelOpen, vrMenuHand } from '../../stores/sceneStore'
	import { vrHovered, controllerIndexFor } from '$lib/vr/vrControls'
	import { vrAiGroup, vrAiMessages, vrAiBusy, vrAiStatus, vrAiReady, vrSttReady, vrAiNotice, vrAiTitle, vrAiHint, mountVRAiPanel, talkBindingLabel, vrHf, askAi, vrAiAgent } from '$lib/vr/aiPanel.js'
	import { aiReady } from '$lib/ai/providers.js'
	import { agentChatState, agentTargets, agentStatusOf, peerLabel } from '$lib/agentChat.js'
	import { samePeer } from '$lib/agentChatCore.js'
	import { dictation } from '$lib/ai/sttCapture.js'
	import { speakReplies, loadSpeech } from '$lib/ai/aiState.js'
	import { hapticPulse } from '$lib/vr/haptics.js'
	import { vrIconTexture } from '$lib/vr/icons.js'
	import { LUCIDE_NODES } from '$lib/vr/iconData.js'
	import { applyWindowPose } from '$lib/vr/vrWindowPoses'
	import { menuPoseFromController } from '$lib/vr/vrRadialMenu'

	// VR AI chat panel (36-vr-ai, plan F1): Tools ▸ AI. The SAME thread as the desktop AI Assistant window
	// (aiMessages, mirrored by vr/aiPanel.js at <= 5 updates/s while an answer streams), drawn with an AI
	// look of its own — a violet header with the sparkles icon — so it never reads as the peer chat panel
	// beside it. Controls are named vrai-* for the raycast; the panel follows the menu hand and the 111
	// grab/persist applies (window id `ai`). Unconfigured: a hint row points at desktop Settings ▸ AI.
	// F2: the mic button (hold to talk, release to send) with a red dot while it listens.

	const { renderer } = useThrelte()

	const WIDTH = 0.32
	const ROW_H = 0.03
	const MAX = 7
	const HEADER_H = 0.03
	// two lines of the row font fit a row; a longer message shows its start (its END while it streams)
	const ROW_CHARS = 110
	// tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var())
	const AI_ACCENT = '#7c5cff'
	const AI_HEADER = '#2b2257'
	// tokens-ok-end

	let group: any = $state(null)

	$effect(() => {
		vrAiGroup.set($vrAiPanelOpen ? group : null)
	})

	onMount(() => mountVRAiPanel())

	// the Hands-free button's icon (lucide audio-lines, ISC). Added from this lazy chunk, not iconData.js: that file is on
	// the play page's boot, which has no bytes to spare (voice-hf-vr-phones)
	;(LUCIDE_NODES as any)['audio-lines'] ??= ['M2 10v3', 'M6 6v11', 'M10 3v18', 'M14 8v7', 'M18 5v13', 'M22 10v3'].map((d) => ['path', { d }])

	// voice-hf-vr-phones: HANDS-FREE in the headset, the same mode as the AI window's button (ai/handsFree.js, loaded
	// with the speech modules on the first press through loadSpeech(): nothing of it is on a boot). The panel is the
	// session's window (owner 'vr'): its turns go out through askAi (the assistant, or the agent the desktop window
	// talks to), and closing the panel (or leaving VR, which closes it) ends it. The talk binding never switches the
	// mode: while the assistant speaks, its press cuts the voice and listening starts again; otherwise it is
	// hold-to-talk as before (hands-free waits while dictation holds the microphone).
	let hf: any = $state.raw(null)
	let hfView = $state.raw({ state: 'off', ask: false, notice: '', headphones: false, owner: '' })
	let hfUnsub: (() => void) | null = null
	const hfMine = $derived(hfView.owner === 'vr')
	const hfOn = $derived(hfView.state !== 'off')
	/** the notice of a press made here (why it did not start, why it ended), shown for a few seconds */
	let hfNote = $state('')
	let hfNoteTimer: any = null
	$effect(() => {
		const text = hfView.notice
		if (!text || !$vrAiPanelOpen) return
		hfNote = text
		clearTimeout(hfNoteTimer)
		hfNoteTimer = setTimeout(() => (hfNote = ''), 6000)
	})
	// where a spoken turn goes now (main's 197 rule: hands-free does not start without one), the same shape as the AI
	// window's: the agent the panel talks to, or the app's own assistant
	function hfTarget() {
		const id = vrAiAgent()
		if (!id) return { agent: null, aiReady: aiReady() }
		const row = get(agentTargets).find((t: any) => samePeer(t.id, id))
		const st = agentStatusOf(get(agentChatState), id)
		return { agent: { name: row?.name ?? peerLabel(id), present: !!row, muted: !!st?.muted }, aiReady: aiReady() }
	}
	async function hfToggle() {
		if (!$vrAiReady) return hapticPulse(0.4, 80)
		let m: any
		try {
			m = hf ?? (await loadSpeech()).handsFree
		} catch {
			return void (hfNote = 'Hands-free could not load. Check the connection and try again.')
		}
		hfUnsub ??= m.handsFree.subscribe((v: any) => (hfView = v))
		hf = m
		hapticPulse(0.4, 40)
		const view = get(m.handsFree) as any
		if (view.state !== 'off') return m.stopHandsFree()
		// the first start on this device shows what an open microphone means; a second press agrees
		const agreed = view.ask && view.owner === 'vr'
		await m.startHandsFree({ send: askAi, canSend: () => !get(vrAiBusy), busy: () => get(vrAiBusy), target: hfTarget, agreed, owner: 'vr' })
	}
	vrHf.toggle = () => void hfToggle()
	vrHf.talk = () => (hfMine && hfView.state === 'speaking' ? hf.stopPress() : false)
	$effect(() => {
		const busy = $vrAiBusy
		if (hfOn && hfMine) hf?.setBusy(busy)
	})
	// out of sight = off: the panel closing (leaving VR closes it) ends a session it started, and the question
	$effect(() => {
		if (!$vrAiPanelOpen && hfMine && (hfOn || hfView.ask)) hf?.stopHandsFree()
	})
	onDestroy(() => {
		if (hfMine) hf?.stopHandsFree()
		hfUnsub?.()
		delete vrHf.toggle
		delete vrHf.talk
	})
	const hfLine = $derived(
		hfView.state === 'speaking'
			? hfView.headphones
				? 'Speaking. Talk to interrupt'
				: `Speaking. Press ${talkBindingLabel()} to stop`
			: hfView.state === 'sending' || hfView.state === 'thinking'
				? 'Thinking'
				: hfOn
					? 'Listening'
					: ''
	)

	let recent = $derived(($vrAiMessages as any[]).slice(-MAX))
	const panelH = HEADER_H + MAX * ROW_H + 0.075

	function rowText(m: any) {
		let text = String(m.content ?? '').replace(/\s+/g, ' ').trim()
		if (text.length > ROW_CHARS) text = m.streaming ? '…' + text.slice(-ROW_CHARS) : text.slice(0, ROW_CHARS) + '…'
		if (m.role === 'tool-status') return '· ' + text
		if (m.role === 'error') return '! ' + text
		return text + (m.streaming ? ' ▋' : '')
	}
	// tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var())
	const ROW_COLORS: Record<string, string> = {
		user: '#f2efff',
		assistant: '#e8ecf2',
		'tool-status': '#8b93a1',
		summary: '#5fd39a',
		error: '#ff8a80'
	}
	// tokens-ok-end

	const controllerPosition = new THREE.Vector3()
	const controllerQuaternion = new THREE.Quaternion()
	const LIFT = new THREE.Vector3(0, 0.2, 0)

	useTask(() => {
		if (!group || !$vrAiPanelOpen || !renderer.xr.isPresenting) return
		const session = renderer.xr.getSession()
		if (!session) return
		const index = controllerIndexFor($vrMenuHand) // 194/210: by handedness, reorder-safe
		if (index < 0) return
		const controller = renderer.xr.getController(index)
		controller.getWorldPosition(controllerPosition)
		controller.getWorldQuaternion(controllerQuaternion)
		const pose = menuPoseFromController(THREE, controllerPosition, controllerQuaternion)
		pose.position.add(LIFT.clone().applyQuaternion(controllerQuaternion))
		applyWindowPose(group, 'ai', pose)
	})

	const top = panelH / 2
	const bottom = -panelH / 2
	const statusY = bottom + 0.05
	const MIC_W = 0.03

	// tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var())
	// the hovered state passed in so the template re-renders on it (a helper reading a store is untracked)
	function micColor(state: string, hovered: string | null, ready: boolean) {
		if (state === 'recording') return '#d93025'
		if (state === 'transcribing') return '#6b5bd6'
		if (!ready) return '#30343c'
		return hovered === 'ai:mic' ? '#4b3aa8' : '#3a3f4a'
	}
	// tokens-ok-end
	const inputY = bottom + 0.018
</script>
<!-- tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var()) -->

{#if $vrAiPanelOpen}
	<T.Group bind:ref={group} name="vr-ai-panel">
		<!-- backdrop -->
		<T.Mesh position={[0, 0, -0.004]}>
			<T.PlaneGeometry args={[WIDTH + 0.02, panelH + 0.02]} />
			<T.MeshBasicMaterial color="#11151c" transparent forceSinglePass opacity={0.92} side={THREE.DoubleSide} />
		</T.Mesh>
		<!-- the AI header: violet bar, sparkles, title, close -->
		<T.Mesh position={[0, top - HEADER_H / 2 + 0.004, -0.002]}>
			<T.PlaneGeometry args={[WIDTH + 0.02, HEADER_H]} />
			<T.MeshBasicMaterial color={AI_HEADER} side={THREE.DoubleSide} />
		</T.Mesh>
		{#if vrIconTexture('sparkles')}
			<T.Mesh position={[-WIDTH / 2 + 0.012, top - HEADER_H / 2 + 0.004, 0.002]}>
				<T.PlaneGeometry args={[0.014, 0.014]} />
				<T.MeshBasicMaterial map={vrIconTexture('sparkles')} color="#c9bcff" transparent forceSinglePass depthWrite={false} side={THREE.DoubleSide} />
			</T.Mesh>
		{/if}
		<Text
			text={$vrAiTitle}
			color="#f2efff"
			fontSize={0.011}
			anchorX="left"
			anchorY="middle"
			position={[-WIDTH / 2 + 0.026, top - HEADER_H / 2 + 0.004, 0.002]}
		/>
		<!-- fw-voice-replies: "Speak replies", the same switch as the desktop window's -->
		<T.Mesh name="vrai-speak" position={[WIDTH / 2 - 0.036, top - HEADER_H / 2 + 0.004, 0]}>
			<T.CircleGeometry args={[0.009, 20]} />
			<T.MeshBasicMaterial color={$vrHovered === 'ai:speak' ? '#4b3aa8' : $speakReplies ? '#6a55d8' : '#3a3f4a'} side={THREE.DoubleSide} />
		</T.Mesh>
		{#if vrIconTexture('volume-2')}
			<T.Mesh position={[WIDTH / 2 - 0.036, top - HEADER_H / 2 + 0.004, 0.002]}>
				<T.PlaneGeometry args={[0.011, 0.011]} />
				<T.MeshBasicMaterial map={vrIconTexture('volume-2')} color={$speakReplies ? '#ffffff' : '#7a808a'} transparent forceSinglePass depthWrite={false} side={THREE.DoubleSide} />
			</T.Mesh>
		{/if}
		<!-- voice-hf-vr-phones: "Hands-free", the AI window's button; lit while it is on -->
		<T.Mesh name="vrai-handsfree" position={[WIDTH / 2 - 0.06, top - HEADER_H / 2 + 0.004, 0]}>
			<T.CircleGeometry args={[0.009, 20]} />
			<T.MeshBasicMaterial color={$vrHovered === 'ai:handsfree' ? '#4b3aa8' : hfOn && hfMine ? '#6a55d8' : '#3a3f4a'} side={THREE.DoubleSide} />
		</T.Mesh>
		{#if vrIconTexture('audio-lines')}
			<T.Mesh position={[WIDTH / 2 - 0.06, top - HEADER_H / 2 + 0.004, 0.002]}>
				<T.PlaneGeometry args={[0.011, 0.011]} />
				<T.MeshBasicMaterial map={vrIconTexture('audio-lines')} color={hfOn && hfMine ? '#ffffff' : '#7a808a'} transparent forceSinglePass depthWrite={false} side={THREE.DoubleSide} />
			</T.Mesh>
		{/if}
		<T.Mesh name="vrai-close" position={[WIDTH / 2 - 0.012, top - HEADER_H / 2 + 0.004, 0]}>
			<T.CircleGeometry args={[0.009, 20]} />
			<T.MeshBasicMaterial color={$vrHovered === 'ai:close' ? '#ff4000' : '#463a80'} side={THREE.DoubleSide} />
		</T.Mesh>
		<Text text="✕" color="#ffffff" fontSize={0.008} anchorX="center" anchorY="middle"
			position={[WIDTH / 2 - 0.012, top - HEADER_H / 2 + 0.004, 0.002]} />

		<!-- the thread (the last few turns) -->
		{#if !$vrAiReady}
			<Text
				text={$vrAiHint || 'The AI assistant needs a Chat provider: set one up in Settings ▸ AI on desktop. The assistant uses the same provider here.'}
				color="#c9bcff"
				fontSize={0.0085}
				anchorX="center"
				anchorY="middle"
				textAlign="center"
				maxWidth={WIDTH - 0.04}
				position={[0, 0.01, 0.002]}
			/>
		{:else if recent.length === 0}
			<Text text={'Ask the assistant to build or change the scene.'} color="#9aa4b2" fontSize={0.008}
				anchorX="center" anchorY="middle" maxWidth={WIDTH - 0.04} position={[0, 0.01, 0.002]} />
		{/if}
		{#each recent as m, i (i)}
			{@const y = top - HEADER_H - 0.012 - i * ROW_H - ROW_H / 2}
			{#if m.role === 'user'}
				<!-- your turn: a violet chip on the right -->
				<T.Mesh position={[WIDTH / 2 - 0.01 - (WIDTH * 0.7) / 2, y, 0.0005]}>
					<T.PlaneGeometry args={[WIDTH * 0.7, ROW_H - 0.004]} />
					<T.MeshBasicMaterial color={AI_ACCENT} transparent forceSinglePass opacity={0.35} side={THREE.DoubleSide} />
				</T.Mesh>
				<Text
					text={rowText(m)}
					color={ROW_COLORS.user}
					fontSize={0.0075}
					anchorX="right"
					anchorY="middle"
					textAlign="right"
					position={[WIDTH / 2 - 0.014, y, 0.002]}
					maxWidth={WIDTH * 0.7 - 0.01}
					clipRect={[-WIDTH, -ROW_H / 2, 0, ROW_H / 2]}
				/>
			{:else}
				<Text
					text={rowText(m)}
					color={ROW_COLORS[m.role] ?? '#e8ecf2'}
					fontSize={m.role === 'assistant' ? 0.0078 : 0.0068}
					anchorX="left"
					anchorY="middle"
					position={[-WIDTH / 2 + 0.01, y, 0.002]}
					maxWidth={WIDTH - 0.02}
					clipRect={[0, -ROW_H / 2, WIDTH, ROW_H / 2]}
				/>
			{/if}
		{/each}

		{#if hfView.ask && hfMine}
			<!-- the first start on this device: what an open microphone means, over the thread, before it opens -->
			<T.Mesh name="vr-ai-hf-ask" position={[0, 0.01, 0.0025]}>
				<T.PlaneGeometry args={[WIDTH, 0.1]} />
				<T.MeshBasicMaterial color="#1b1636" side={THREE.DoubleSide} />
			</T.Mesh>
			<Text
				text={'Hands-free keeps the microphone on. What it hears is sent to your voice typing service and then to the assistant as your message. People near you are heard too.\n\nPress Hands-free again to start.'}
				color="#f2efff"
				fontSize={0.0082}
				anchorX="center"
				anchorY="middle"
				textAlign="center"
				maxWidth={WIDTH - 0.03}
				position={[0, 0.01, 0.004]}
			/>
		{/if}
		<!-- the status line: hands-free's state, a run in flight (with STOP), listening, transcribing, a note, or the talk hint -->
		{#if hfOn && hfMine && (hfView.state === 'speaking' || (!$vrAiBusy && $dictation.state === 'idle'))}
			<!-- voice-hf-vr-phones: Listening / Thinking / Speaking; a press on the Speaking line cuts the voice -->
			<T.Mesh name="vrai-hfline" position={[0, statusY, 0]}>
				<T.PlaneGeometry args={[WIDTH - 0.01, 0.018]} />
				<T.MeshBasicMaterial color={hfView.state === 'speaking' && $vrHovered === 'ai:hfline' ? '#4b3aa8' : '#1b1f27'} side={THREE.DoubleSide} />
			</T.Mesh>
			<T.Mesh name="vr-ai-hf-dot" position={[-WIDTH / 2 + 0.014, statusY, 0.002]}>
				<T.CircleGeometry args={[0.004, 16]} />
				<T.MeshBasicMaterial color={hfView.state === 'speaking' ? '#7c5cff' : '#5fd39a'} side={THREE.DoubleSide} />
			</T.Mesh>
			<Text text={hfLine} color="#e8ecf2" fontSize={0.0075} anchorX="left" anchorY="middle"
				position={[-WIDTH / 2 + 0.024, statusY, 0.002]} />
		{:else if $vrAiBusy}
			<Text
				text={$vrAiStatus || 'Working…'}
				color="#c9bcff"
				fontSize={0.0075}
				anchorX="left"
				anchorY="middle"
				position={[-WIDTH / 2 + 0.01, statusY, 0.002]}
			/>
			<T.Mesh name="vrai-stop" position={[WIDTH / 2 - 0.035, statusY, 0]}>
				<T.PlaneGeometry args={[0.05, 0.018]} />
				<T.MeshBasicMaterial color={$vrHovered === 'ai:stop' ? '#ff4000' : '#8a2b2b'} side={THREE.DoubleSide} />
			</T.Mesh>
			<Text text="Stop" color="#ffffff" fontSize={0.0075} anchorX="center" anchorY="middle"
				position={[WIDTH / 2 - 0.035, statusY, 0.002]} />
		{:else if $dictation.state === 'recording'}
			<T.Mesh name="vr-ai-rec-dot" position={[-WIDTH / 2 + 0.014, statusY, 0.002]}>
				<T.CircleGeometry args={[0.004, 16]} />
				<T.MeshBasicMaterial color="#ff3b30" side={THREE.DoubleSide} />
			</T.Mesh>
			<Text text="Listening… let go to send" color="#ffb4ae" fontSize={0.0075} anchorX="left" anchorY="middle"
				position={[-WIDTH / 2 + 0.024, statusY, 0.002]} />
		{:else if $dictation.state === 'transcribing'}
			<Text text="Transcribing…" color="#c9bcff" fontSize={0.0075} anchorX="left" anchorY="middle"
				position={[-WIDTH / 2 + 0.01, statusY, 0.002]} />
		{:else if $vrAiNotice || hfNote}
			<Text text={$vrAiNotice || hfNote} color="#ffcf70" fontSize={0.0072} anchorX="left" anchorY="middle"
				maxWidth={WIDTH - 0.02} position={[-WIDTH / 2 + 0.01, statusY, 0.002]} />
		{:else if $vrAiReady && $vrSttReady}
			<Text text={`Hold ${talkBindingLabel()} or the mic to talk`} color="#6c7480" fontSize={0.007} anchorX="left"
				anchorY="middle" position={[-WIDTH / 2 + 0.01, statusY, 0.002]} />
		{/if}

		<!-- input row: opens the VR keyboard (116); the mic beside it is a hold-to-talk button (F2) -->
		<T.Mesh name="vrai-input" position={[-MIC_W / 2, inputY, 0]}>
			<T.PlaneGeometry args={[WIDTH - 0.02 - MIC_W, 0.024]} />
			<T.MeshBasicMaterial
				color={!$vrAiReady || $vrAiBusy ? '#22262d' : $vrHovered === 'ai:input' ? '#4b3aa8' : '#2a2f38'}
				side={THREE.DoubleSide}
			/>
		</T.Mesh>
		<Text
			text={!$vrAiReady ? ($vrAiHint ? 'Not available now' : 'Set up AI on desktop first') : $vrAiBusy ? 'Answering…' : '＋ Ask AI…'}
			color={!$vrAiReady || $vrAiBusy ? '#6c7480' : '#c8d0da'}
			fontSize={0.0085}
			anchorX="center"
			anchorY="middle"
			position={[-MIC_W / 2, inputY, 0.002]}
		/>
		<T.Mesh name="vrai-mic" position={[WIDTH / 2 - 0.01 - MIC_W / 2 + 0.004, inputY, 0]}>
			<T.CircleGeometry args={[0.0115, 24]} />
			<T.MeshBasicMaterial color={micColor($dictation.state, $vrHovered, $vrSttReady)} side={THREE.DoubleSide} />
		</T.Mesh>
		{#if vrIconTexture('mic')}
			<T.Mesh position={[WIDTH / 2 - 0.01 - MIC_W / 2 + 0.004, inputY, 0.002]}>
				<T.PlaneGeometry args={[0.013, 0.013]} />
				<T.MeshBasicMaterial map={vrIconTexture('mic')} color={$vrSttReady ? '#ffffff' : '#7a808a'} transparent forceSinglePass depthWrite={false} side={THREE.DoubleSide} />
			</T.Mesh>
		{/if}
	</T.Group>
{/if}
<!-- tokens-ok-end -->
