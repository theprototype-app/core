# src/components: guidance for agents

Rules for components sit with their logic, by topic, in `src/lib/guidance/`. Read the topic file before you
change one of these (grep it for the component name first). `hud/`, `menu/` and `menu/connect/` have their own `CLAUDE.md`.

- `src/lib/guidance/boot-diet.md`: `editors/LazyDockWindow.svelte`.
- `src/lib/guidance/editor-ui.md`: `menu/CameraPipWindow.svelte`.
- `src/lib/guidance/flow.md`: `editors/nodes/Socket.svelte`.
- `src/lib/guidance/game.md`: `editors/nodes/GameCameraNode.svelte`, `hud/HudLayer.svelte`, `play/PointerLockControls.svelte`.
- `src/lib/guidance/hud.md`: `editors/nodes/HudNode.svelte`, `editors/HudEditor.svelte`.
- `src/lib/guidance/library.md`: `editors/TransferLog.svelte`, `editors/Explorer.svelte`, `menu/dialogs/StorageModal.svelte`, `editors/FilePreviewWindow.svelte`, `editors/ModelPreview.svelte`, `editors/ModelPreviewWindow.svelte`, `editors/AudioPlayer.svelte`, `editors/AnimationPlayer.svelte`.
- `src/lib/guidance/mesh-edit.md`: `menu/MeshEditPopup.svelte`, `ui/ToolboxWindow.svelte`, `menu/toolbars/SculptToolbar.svelte`.
- `src/lib/guidance/network.md`: `menu/FailedInviteJoins.svelte`.
- `src/lib/guidance/open-core.md`: `CloudSlot.svelte`.
- `src/lib/guidance/permissions.md`: `menu/LocalObjects.svelte`.
- `src/lib/guidance/physics.md`: `menu/SimControls.svelte`, `play/PlayReticle.svelte`.
- `src/lib/guidance/rooms.md`: `menu/Users.svelte`.
- `src/lib/guidance/scene-objects.md`: `CameraPreview.svelte`.
- `src/lib/guidance/shaders.md`: `editors/ShaderEditor.svelte`, `editors/ShaderSidebar.svelte`, `editors/nodes/ShaderNode.svelte`, `editors/nodes/ShaderTexturePicker.svelte`, `editors/nodes/ShaderVectorInput.svelte`, `editors/ShaderCodePane.svelte`.
- `src/lib/guidance/uv-editor.md`: `editors/UvEditor.svelte`.
- `src/lib/guidance/svelte.md` and `src/lib/guidance/css-layout.md`: every component (runes, stores, actions, layout, z-index).
