<script>
	// 36-share (B13) — the recorder's two per-frame hooks, inside threlte's scheduler (the 15-H
	// rule: anything that must agree with a rendered frame may not own a requestAnimationFrame).
	//   pose    — after the main stage (OrbitControls has updated), before the render: the camera
	//             is where the recording wants it for THIS frame
	//   capture — after the render stage: the drawing buffer still holds the frame just drawn
	// Both are one null check while nothing records. It also hands the recorder threlte's own
	// pixel-ratio knob, so a 1080p recording from a small viewport is rendered sharp. 65 M4: the
	// frame-exact export (offlineRender.js) borrows the same two stages through recorder.js.
	import { onDestroy } from 'svelte';
	import { useStage, useTask, useThrelte } from '@threlte/core';
	import { registerRecordingDriver, recordingBeforeRender, recordingAfterRender } from '$lib/recording/recordingStores.js'; // boot-diet-191: the stages, not the recorder

	const { mainStage, renderStage, dpr, invalidate } = useThrelte();
	const poseStage = useStage('tp-recording-pose', { after: mainStage, before: renderStage });
	const captureStage = useStage('tp-recording-capture', { after: renderStage });
	useTask(recordingBeforeRender, { stage: poseStage, autoInvalidate: false });
	useTask(recordingAfterRender, { stage: captureStage, autoInvalidate: false });

	onDestroy(
		registerRecordingDriver({
			getDpr: () => dpr.current,
			setDpr: (v) => dpr.set(v),
			// 65 M4: the frame-exact export asks for every frame it needs
			invalidate
		})
	);
</script>
