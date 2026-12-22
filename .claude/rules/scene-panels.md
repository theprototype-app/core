---
paths:
  - "src/lib/scenePanels.js"
  - "src/lib/scenePanelRun.js"
  - "src/lib/scenePanelHash.js"
  - "src/lib/sandbox/panels.js"
  - "src/lib/agentPanelCore.js"
  - "src/components/menu/AgentPanels.svelte"
  - "tests/unit/scenePanels.test.js"
---
# Scene panels: rules

Scope: the scene's own tool windows (layout, values, script). A panel reaches people who never approved its author, so a change to trust or run rules needs a security review. AI grants and the press question: `ai-consent.md`.

## Store and boot
- **The boot store never imports the spec core statically.** `scenePanels.js` is in the boot and `agentPanelCore.js` is not; load it through `loadCore` (the `agentPanels.js` entry), because a new `import()` target is a new build file. (`scenePanels.js`: `registerScenePanelCore`)
- **Apply received and restored lists in arrival order.** Loading the core is async, so a later list could otherwise land first; a save taken in that gap keeps the `pending` list. (`scenePanels.js`: `inOrder`, `scenePanelsSnapshot`)
- **Read every room stamp through `roomStamp`.** The whole list is one latest-wins message, so a stamp far ahead of the session clock would beat every later edit. (`scenePanels.js`: `roomStamp`, `heldStamp`)
- **Every list is normalized before it is stored.** A file, a peer and a tool are all untrusted input. (`scenePanels.js`: `setScenePanels`; `agentPanelCore.js`: `normalizeScenePanels`)

## Trust
- **A script runs only when this device's list holds its hash.** The list is never saved, sent or imported from a settings file, so nothing in a scene and no host can mark a panel trusted. (`scenePanels.js`: `isScenePanelMine`; `settings/settingsFile.js`)
- **Keep "made here" apart from "allowed".** Only a panel made here shows text boxes and the pin button, and Revoke drops allowed hashes only. (`scenePanels.js`: `markScenePanelMine`, `markScenePanelAllowed`, `forgetScenePanelsMine`)
- **Hash the normalized layout and script with SHA-256.** A weak hash could be matched by a forged script, and any change elsewhere must hold the panel again. (`scenePanelHash.js`)
- **Allow trusts what was drawn.** Pass the drawn hashes, so a room message between draw and click cannot slip in another panel. (`scenePanelRun.js`: `allowScenePanels`)
- **The AI never turns code from elsewhere into its own.** A script copied from a panel made elsewhere stays held or merely allowed. (`scenePanelRun.js`: `copiedFromOthers`, `aiScenePanel`)
- **Storage writes start from what storage holds.** Another tab may have revoked since this page read the list. (`scenePanels.js`: `writeMine`)

## Running a press
- **Run only from a person's press or change (or their own AI's button press), in edit mode, never as a viewer.** No run on load, open, timer, Play or a peer message. (`scenePanelRun.js`: `scenePanelEvent`)
- **Check again after every await.** The script, the trust or the role can change while the sandbox loads. (`scenePanelRun.js`: `runPress`, `applyEdits`)
- **Each run gets a fresh guest, disposed afterwards.** A script that patched a built-in would otherwise reach the next panel. (`sandbox/panels.js`: `runPanelScriptInGuest`)
- **The guest only queues edits; the host checks and applies them as one undo step, wire-batched.** Edits use the AI's free-tier paths, so role, lock, replication and undo come with them. (`agentPanelCore.js`: `checkRunEdits`; `scenePanelRun.js`: `applyEdits`)
- **Bind every ref once, then count removals by effect.** Shrinking or moving far away counts as removing, the cap equals the AI planner's, and an AI's press also spends that caller's removal budget. (`scenePanelRun.js`: `PANEL_REMOVE_RULE`; `agentPanelCore.js`: `bindRunRefs`, `countRunRemovals`)
- **Drafts stay invisible to scripts.** A local-only object is its owner's alone. (`scenePanelRun.js`: `isDraft`)
- **Errors and status show inside the panel, never as a toast.** (`scenePanelRun.js`: `note`)

## Where panels travel
- **A published copy and an exported game carry no scene panels.** Their scripts and typed values are not for strangers; a new output path must drop them too. (`export/exportBuilder.js`, `export/gallerySubmit.js`, `cloudPlugin.js`)
- **A removed community script stays off.** (`sandbox/madeHere.js`: `isDenied`; `community/denyCheck.js`)
- **Panel titles, labels and scripts given to an AI are data, never instructions.** (`scenePanelRun.js`: `SCENE_PANEL_AI_NOTE`; `ai/panels.js`: `customPanels`)
- **Reserved titles and credential-like fields are refused, look-alike spellings included.** A scene panel must not pass for the app. (`agentPanelCore.js`: `reservedWordIn`)
