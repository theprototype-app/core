<!-- VR stick locomotion (agreed map): LEFT stick moves/strafes — toward the
     controller aim when "VR flying" is on, horizontally otherwise; holding
     the LEFT grip switches the stick to pan/elevate. The right stick does
     snap turn + teleport (vrControls.js); right grip drags the world.
     36 (plan 55): "left" is the MOVE binding's hand — Settings ▸ VR ▸ Controls. -->
<script lang="ts">
	import * as THREE from 'three';
	import { useThrelte, useTask } from '@threlte/core';
	import { vrFlying, vrMenuOpen, vrObjectsPanelOpen, vrSettingsPanelOpen, vrGrabbedHand } from '../../stores/sceneStore';
	import { computeMoveOffset, worldScale, twoGripStretchActive, controllerIndexFor, vrNavigationSuppressed, tickVRInteractLocomotion, stickOwned } from '$lib/vr/vrControls';
	import { inputClaims } from '$lib/inputRuntime';
	import { frameDistance } from '$lib/realStep'; // 92-correct row 4
	import { handOf, oneHandedHand } from '$lib/vr/bindings.js';

	const { renderer, camera, scene } = useThrelte();
	const { xr } = renderer;

	// dolly keeps camera + controllers together (peers/spectate rely on it)
	const dolly = new THREE.Group();
	dolly.position.set(0, 0, 0);
	dolly.name = 'dolly';
	scene.add(dolly);
	dolly.add(camera.current);

	const cameraDir = new THREE.Vector3();
	const aimDir = new THREE.Vector3();

	useTask((delta) => {
		const controller1 = xr.getController(0);
		const controller2 = xr.getController(1);
		// controls must live on the dolly or they will not move with it
		dolly.add(controller1);
		dolly.add(controller2);
		dolly.add(xr.getControllerGrip(0));
		dolly.add(xr.getControllerGrip(1));

		const session = renderer.xr.getSession();
		if (!session) return;
		if ($vrMenuOpen || $vrObjectsPanelOpen || $vrSettingsPanelOpen) return; // menu/panel own the sticks (74/101; 36 settings)
		// K-C: a module drives instead; 33: 'sticks' claims BOTH sticks (move, turn, teleport)
		if ($inputClaims.includes('locomotion') || $inputClaims.includes('sticks')) return;
		// 30b P3: INTERACT walks like a game (collision, gravity, step-up; no fly or teleport
		// unless the play block allows them) — a held object does not stop your feet
		if (tickVRInteractLocomotion(delta, session)) return;
		const moveHand = handOf('move');
		if ($vrGrabbedHand === moveHand || $vrGrabbedHand === 'both') return; // a grab owns its hand's stick (100)
		if (stickOwned(moveHand)) return; // 37: so does the VR sculpt brush (size/strength on that stick)
		if (twoGripStretchActive()) return; // 186: both grips + sticks stretch, not move
		// D9: world pan/grab write reference-space offsets themselves, and the
		// mesh-edit gestures read the sticks for reel/scale — never also move
		if (vrNavigationSuppressed()) return;
		const space = xr.getReferenceSpace();
		if (!space) return;

		xr.getCamera(camera.current).getWorldDirection(cameraDir);

		for (const source of session.inputSources) {
			if (!source.gamepad || source.handedness !== moveHand) continue;
			const axes = source.gamepad.axes;
			const grip = !!source.gamepad.buttons[1]?.pressed;
			// aim of the left controller (pitch included) for flying — 194/210: the
			// controller SLOT by handedness, not the inputSources order (they diverge)
			aimDir.set(0, 0, -1).applyQuaternion(xr.getController(controllerIndexFor(moveHand)).getWorldQuaternion(new THREE.Quaternion()));
			// 53 (A7): one-handed, sideways turns — the stick only flies forward/back (pushed more that way)
			const one = !!oneHandedHand();
			const sx = axes[2] ?? 0;
			const sy = axes[3] ?? 0;
			const offset = computeMoveOffset({
				x: one ? 0 : sx,
				y: one && Math.abs(sy) <= Math.abs(sx) ? 0 : sy,
				grip,
				flying: $vrFlying,
				aimDir: { x: aimDir.x, y: aimDir.y, z: aimDir.z },
				cameraDir: { x: cameraDir.x, y: cameraDir.y, z: cameraDir.z },
				// grabbed-world scale (71): body-relative speed stays constant. 92-correct row 4: 0.05 was per
				// FRAME (3 m/s at 60 Hz, 6 m/s on a 120 Hz headset); now 3 m/s at any refresh rate
				speed: frameDistance(0.05, delta) * worldScale()
			});
			// 30b P3: EDIT flies through walls (the dungeon raster clamp that stood here is the
			// Interact walker's job now — the user's ask: "go through walls ... only in edit")
			if (offset.x || offset.y || offset.z)
				xr.setReferenceSpace(space.getOffsetReferenceSpace(new XRRigidTransform(offset)));
		}
	});
</script>
