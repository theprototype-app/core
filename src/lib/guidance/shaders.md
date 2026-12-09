# shaders: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Shader backends: inject and shaderfrog
Files: `src/lib/shaderBackends.js:47` (`registerShaderBackend`), `vite.config.ts:123` (`fixShaderfrogArrayVaryings`), `src/lib/sdk/backends.js:75`
- Shader graphs are per-object and scene-default node materials. `shaderBackends` is the `registerShaderBackend(key, label, compile)` registry (the uvUnwrap shape; a backend may be async).
- `inject` (onBeforeCompile, patching three's own shader at its chunk anchors) is the default. Why: it is about 1000x faster than the alternative and the only backend that tracks a scene's light set.
- `shaderfrog` (`@shaderfrog/core` behind a dynamic import) stays as the "power" backend because it can rewrite the whole program. `fixShaderfrogArrayVaryings()` in `vite.config.ts` is what makes it work with shadows at all.
- Inject anchors: albedo `<map_fragment>`; opacity `<alphamap_fragment>` (still ahead of `<alphatest_fragment>`) plus `transparent = true` on the clone; roughness and metalness at their own maps; normal `<normal_fragment_maps>` (after `<normal_fragment_begin>` declared it); emissive `<emissivemap_fragment>`; ao `<aomap_fragment>` (after `<lights_fragment_end>`, so `reflectedLight` exists); vertex `<begin_vertex>` as `transformed += expr`.
- `customProgramCacheKey` hashes both stages.
- Two limits shared with three's own displacementMap, documented at the tap: normals are not recomputed, and the shadow pass uses a separate depth material the injection never reaches, so a displaced object casts its undisplaced silhouette.
- `api.registerShaderBackend(key, label, compile)` namespaces the key as `mod-<id>-<key>`, returns its promise, and tears down through the module journal.
- An unknown backend falls back to inject with `userData.shaderBackendFallback` stamped (`src/lib/shaderBackends.js:97`). Why: not only the disabled case; a peer that never had the module receives a graph naming it.

## Shader catalog and the graph compiler
Files: `src/lib/shaderCatalog.js:23` (`nativeType`), `src/lib/shaderCompile.js:422` (`compileShaderGraphToIR`), `src/lib/shaderCompile.js:74` (`VERTEX_EQUIVALENT`)
- `shaderCatalog` is curated node defs as pure data plus a GLSL emitter each, and one raw-GLSL escape node: 46 defs in groups Input/Math/Channel/UV/Utility/Output.
- A multi-output def must declare `nativeType` (what `emit` returns). Why: the compiler declares one temp per node and the swizzled outputs read it, so the temp cannot be typed by whichever output a graph wired first (Texture read through `.a` used to emit `float t = texture2D(...)`).
- A def may declare `stages` (absent = both). View direction, Fresnel and Normal map are fragment-only.
- `compileShaderGraphToIR` is a memoised DFS from the Surface node's wired taps: every node is hoisted into a temp (a reused subgraph compiles once), types are coerced explicitly, cycles are guarded, and per-node `requires` fold into three's defines.
- Two passes: the fragment taps (albedo/emissive/roughness/metalness/normal/opacity/ao) and a vertex pass for `position` displacement. Each has its own body, temps and cycle guard (the stages are different programs); uniforms and preludes are shared.
- `emit` receives the `stage`. An unwired socket's default is translated through `VERTEX_EQUIVALENT` (vUv -> the `uv` attribute, normalize(vNormal) -> objectNormal) as one central rule. Why: a forgotten per-socket annotation fails silently, because vUv exists in a vertex shader as an `out`, so it compiles and reads nothing.
- The manual is a `doc` line per def in a `DOCS` map (helper-made nodes have no literal to hang one on). One string feeds the info pane, the palette tooltip and the docs-site tables. The `shader-node-docs` suite fails if a node ships without one.

## Shader textures resolve by Explorer hash
Files: `src/lib/shaderTextures.js:19`
- `shaderTextures` resolves an Explorer content hash to a THREE.Texture, cached per hash, with an `assetShare.requestAsset` pull and a listener-driven retry when the bytes land (golden rule 9).
- Never embed a dataURL the way material textures do. Why: a graph document replicates whole on every edit, so an embedded image would re-send the texture to every peer on each slider nudge.
- Wrap is repeat. Why: Tiling and Panner push uv outside 0..1 by design.
- An unresolved hash holds a 1x1 white placeholder. Why: three substitutes its own empty texture for a null sampler and that samples to zero, so a late joiner would look at a black object while the pull ran.

## Shader graph documents and sync
Files: `src/lib/shaderGraph.js:287` (`setShaderGraphFor`), `src/lib/shaderGraph.js:232` (`graphKeyFor`), `src/lib/shaderSync.js:5`
- Documents are keyed `'scene' | objectUuid | 'post:<id>'` (the flowGraphs precedent). `graphKeyFor` resolves own -> scene default -> the object's real material.
- `setShaderGraphFor` is the single write path (the setPhysicsFor precedent; `silent` is for the applier).
- Also here: `captureBase` / `detachFrom`, and `parkShaderMaterials` hooked into `parkAnimatedAtBase`.
- The compile is debounced and keeps the last good material on failure.
- `shaderSync` carries the wire and the `'shadergraph'` history kind. Its module body calls `registerHistoryKind`, so nothing in history's import subtree may reach it.
- Multi-slot objects are refused (the switchMaterialType precedent).
- The `setuniform` flow node (`src/lib/flowRuntime.js:5637`) writes a live uniform locally per peer (the setcolor pattern: the value already arrives through the replicated flow graph), reached through flowRuntime's primed `shaderRef`. Numbers only. The editor's info pane lists the generated `u_<nodeId>_<param>` names so a flow node has something to address.
- Old peers: a node type a peer does not know keeps the object's own material and shows "Unknown node type" in the editor, with no console errors. Adding a node type needs no new message.

## Shader editor UI
Files: `src/components/editors/ShaderEditor.svelte:569` (`shaderDocked`), `src/components/editors/ShaderSidebar.svelte`, `src/components/editors/nodes/ShaderNode.svelte`, `src/components/editors/nodes/ShaderTexturePicker.svelte`, `src/components/editors/nodes/ShaderVectorInput.svelte`
- `ShaderEditor.svelte` is a `FLOW_FAMILY` dock tab with its own xyflow instance, so flowGraphs and nodesync stay untouched. Scope follows the selection like the node editor's flow graphs, so there is no scope control.
- It has UvEditor's docked/floating split: `shaderDocked` plus `#shader-window` with dragWindow, a keyed focusStack, tabbable, bottomDockable and a corner grip, plus the `dockModeArm` consumer that makes Undock and drag-a-tab-out reach it. All seven dock views behave identically: do not reintroduce a dock-only exception (`panelToggles` once had a `dockOnly` shape and `dockMenu.dockTabItems` withheld "Undock" for it).
- `ShaderNode.svelte` is one generic node for the whole catalog.
- `ShaderTexturePicker.svelte` is a file input that imports into the Explorer, an Explorer drag-drop target, thumbnail, clear and a "waiting for peer" state. It pushes the bytes on assign.
- `ShaderVectorInput.svelte` gives one number field per component for a vec2/vec3/vec4 param. Why: without it the param fell to the generic text input, which wrote the string "1,1" back, and `uniformValue` read it as a colour, so a vec2 became [1,1,1] (this also hit the Vector 2 / Vector 3 nodes).
- Both pickers are shared by the node card and the properties pane, and neither may be wrapped in the card's `<label>`. Why: a nested label double-fires the click.
- The picker's hover card is portaled to body. Why: xyflow transforms its pane, so a `position: fixed` child would be positioned against the panned/zoomed pane.
- The hover card grows upward, anchored by `bottom`. Why: the editor is a bottom dock, so the space above the swatch is empty viewport, and bottom-anchoring needs no height, so a wrapped name cannot push it off screen.
- The node-card name is clamped (58px). Why: xyflow sizes a node to its content, so an unbounded filename stretched the card.
- Inspector Material section: while the whole selection is shader-driven it shows a notice (Open in Shader editor / Detach) and hides the material editors. Why: they would write to the clone the next recompile discards. `fanMat` skips driven members with a counted toast. Cast/receive shadow rows stay (object flags, not material).
- Detach deletes the object's own graph. Why: restoring the base alone is undone by the reconcile. An object driven by the scene default gets an explanation instead of a button that cannot work.
- `openShaderEditor()` (`src/lib/shaderGraph.js:1210`) is the one seam shared by the notice and the objectMenu "Edit shader" entry.

## Shader code view and the hang guard
Files: `src/lib/shaderCode.js:545` (`checkShaderCode`), `src/lib/shaderCodeGuard.js:316` (`shaderCodeGuardForTest`), `src/lib/shaderCodeProbe.worker.js`, `src/components/editors/ShaderCodePane.svelte`
- A document may carry `code: {use, vertex, fragment, uniforms}`. `use` picks code or graph and rides the document, so wire, undo and saves need nothing extra. Surface graphs only (post gets the GLSL and Graph JSON tabs). `shaderCode` is a pure leaf.
- A shader cannot reach DOM or network, so the risk is a hang, guarded in layers:
- Static gate: GLSL ES has no recursion, so loops are the only way to run for ever. `while`/`do` are refused, `for` must count to a constant, and the GLSL expression node refuses `;`, braces and `#`.
- Then the device block list.
- Then a worker probe on its own WebGL2 context at 16x16. Its clock starts when the worker holds the text (module boot under load took 8 s and said nothing about the shader). It must lose its context on exit. Why: the browser sheds the oldest context past about 16, and that is the scene's.
- Then the first frame is boxed by a fence dropped in a microtask from `material.onBeforeRender` and polled on a timer. Why: rAF does not run in XR.
- Context loss turns it all off in the tab.
- A journal in localStorage, written before a GPU can run the hash, makes a crash count at the next boot.
- Verdicts are the device's: never store them in the document, never send them on the wire.
- Field writes are value writes on the same material (no recompile).
- Test seam: `shaderCodeGuardForTest`.

## Driver compile before an app's shader is kept
Files: `src/lib/shaderCodeGuard.js:505` (`shaderSandboxForTest`), `src/lib/shaderCodeGuard.js:384` (`takeAppCompile`), `src/lib/shaderGraph.js:1018` (`candidateMaterial`), `src/lib/postGraphs.js:209` (`checkDriver`), `src/lib/postBackends.js:163` (`effectPassMaterialFor`), `src/lib/ai/lookTools.js:1276` (`checkBeforeKeep`), `src/lib/shaderCode.js:738` (`appCodeProblems`)
- A graph or code from create_shader / edit_shader / assign_shader / shader_code / create_post_graph is first compiled on the scene's renderer but in a scene of its own (one sphere, a fixed light rig, a plain backdrop).
- Surface graph: through inject on the target's own material (memoised per material type per call). Post graph (`postCandidateMaterial`): as the EffectPass it would merge into. Own GLSL: as its ShaderMaterial, only after the worker probe said `ok`.
- The post check must call `pass.recompile()`. Why: a composer only builds the shader at its first render, so without it the check compiled an empty program and passed everything.
- Only a runnable program is written, so a refused graph never reaches the wire and every peer keeps what it had. The older write-compile-revert stays as the backstop for what the sphere cannot show (the object's attributes).
- Time box: `compileAsync` plus a race (8 s, verdict `timeout`) plus `contextLost` (verdict `lost`). It is real only where KHR_parallel_shader_compile exists; without it (headless Chromium on the Mac says so in the console) three's ready check blocks exactly as a first frame would.
- A scene-wide graph (scene default, post) is checked before the host's card, then asks as before (create and edit; shader_code on the scene too).
- An edit that only moves values is the same program (`programSignature`, `src/lib/shaderCode.js:797`) and compiles nothing.
- Pacing: `takeAppCompile(callerApp())` allows 10 driver compiles per sliding minute per app (`connector:<who>` / `agent` / `assistant`, confirmGate).
- With no renderer, catalog-only graphs keep the IR check and free GLSL (a `glsl` node, code) is refused.
- App code is stricter than the person's (`appCodeProblems`): no `#` anywhere, no `precision`, 4,000 characters a stage, then `checkShaderCode`. An app's code is never marked "mine", so peers run it on their own passed probe.
- Tools (set_look, lean tier): `preview_shader` (the sphere picture as `image_url`, encoded by the dispatcher like take_photo; edit scope, since `text` sends driver input), `shader_code` (your GLSL; `use: false` goes back to the graph; a stub-only document is deleted), `shader_glsl` (formatGeneratedGlsl or the code, capped at 6,000, marked data; a read).
- The person's half is the Shader editor's Preview tab (`src/components/editors/ShaderPreview.svelte`, eye icon): the same sandbox, redrawn 400 ms after an edit while open.
- Test seam: `shaderSandboxForTest` (setVerdict / setStuck / setTimeoutMs / resetPacing).
- A peer's or the person's own post graph arrives unchecked: `postGraphs.make` adopts it and asks the driver once per fragment (`checkDriver` -> `driverVerdicts`). A refusal drops the entry and shows the driver's log as the graph's errors.
- The verdict is part of the kind's `signature` (`'refused:' + fragment`, `src/lib/postGraphs.js:192`). Why: Outline rebuilds the chain only when `postStackSignature` (`src/lib/scenePost.js:405`) changes, so a poke of `postStacks` alone rebuilt nothing and the refused program stayed live on the receiving tab.
- Any late verdict that must change what the chain holds goes into a signature, never only into a poke.
- Suites: vitest `tests/unit/shaders108.test.js` and `tests/unit/postGraphDriver.test.js`; e2e `connector-shaders-108` (s9 covers the signature rule; `OLD_APP_URL` = built v1.84.0, `BASE_APP_URL` = built base).

## Post-effect backends
Files: `src/lib/postBackends.js:144` (`compilePostShader`)
- `postBackends` turns a post shader description into a postprocessing `Effect`. Keep it separate from shaderBackends. Why: that one's output is a material, a different object with a different lifecycle, and merging them would hide the difference at the one place it matters.
- The fallback lives in the registry, not in the module-disable path. Why: a peer who never had the module reaches the same unknown key.
- `compilePostShader` falls back to the built-in and reports `fellBackFrom`; the document keeps its original key.

## Post graphs: a shader graph whose output is a post effect
Files: `src/lib/postGraphs.js:431` (`registerPostDomain` call), `src/lib/shaderGraph.js:380` (`registerPostDomain`), `src/lib/shaderCompile.js:196` (`createCompiler`), `src/lib/postGraphPresets.js`
- `src/lib/postGraphs.js` + `postGraphPresets.js` make a shader graph whose output is a post-processing effect.
- `shaderGraph`'s `registerPostDomain` seam keeps the compiler core shared: `createCompiler(graph, outputType)` in `shaderCompile.js` serves both surface and post graphs. Do not fork the compiler for post.
- The post domain differs only in its inputs (SceneColor, SceneDepth, SceneNormal, UV, Time, Resolution) and its terminal (`postOutput`), plus `EffectAttribute.DEPTH` and a NormalPass added on demand.

## A uniform's value must be runtime-ready, not the authored form
Files: `src/lib/shaderCompile.js`
- Convert colour uniform values sRGB to linear, like literals. Why: `'#e62610'` handed to three throws `uniform3fv ... cannot be converted to a sequence` in the render loop every frame.
- A sampler's value starts `null`, with the asset reference alongside. Why: three cannot upload a hash string.

## three's varyings are conditional, so a generated shader must ask for them
Files: `src/lib/shaderCompile.js:447` (`USE_UV`)
- A graph reading UV sets `USE_UV` in `material.defines`. Why: otherwise `vUv` is not declared on an untextured material.
- A body injected before `<normal_fragment_begin>` reads the varying `vNormal`. Why: three's shaded `normal` does not exist yet.

## Per-object compile is already cheap and deduped: do not share one material
Files: `src/lib/shaderGraph.js:928` (`applyMaterial`)
- Do not compile once and clone per object. Why: compile-and-install costs 0.73-0.88 ms per object (24 objects in 17-21 ms), and programs go only 22 -> 23 for 24 objects because `customProgramCacheKey` hashes the injected code.
- Each object's own `base.clone()` is what keeps per-object base colours; sharing flattens them. The number is kept as an assertion.

## A cache beside the tree must poke the store its observers read
Files: `src/lib/shaderGraph.js:928` (`applyMaterial`)
- `applyMaterial` calls `objectsGroup.update(v=>v)` after installing a material; so must any module keeping scene state in a Map. Why: THREE trees are not reactive, so the Inspector's shader notice and its `material` derived saw nothing.

## Shader Detach deletes the graph document
Files: `src/lib/shaderGraph.js:1046` (`detachFrom`), `src/lib/shaderGraph.js:739` (`reconcileShaderGraphs`)
- Detach deletes the document. Why: with the document left, the objectsGroup reconcile (there for late joiners) sees "a graph whose target is not driven" and re-installs it.
- For a scene-inherited graph there is nothing to delete: explain, offer no button.

## The backend fallback lives in the registry lookup, not the disable path
Files: `src/lib/shaderBackends.js:81` (`fellBackFrom`)
- Fall back where the lookup happens. Why: a peer that never installed the module gets the same document and cannot act on a compile refusal.
- Stamp what it fell back from and keep the document's original key, so re-enabling restores the intent.

## A multi-output node's temp takes the node's own `nativeType`
Files: `src/lib/shaderCatalog.js:23` (`nativeType`)
- One temp per node, typed by `nativeType`; each output's type comes from the catalog. Why: typed by the first output read, a Texture reached through `.a` emitted `float t = texture2D(...)`, an error that depended on edge order. Split exists because of this rule.

## A stage-specific value that exists in the other stage fails silently
Files: `src/lib/shaderCompile.js:69`
- Translate stage defaults in one central table, not per socket. Why: `vUv` is an `out` in the vertex stage, so a vertex body reading it compiles and samples nothing.
- Refuse a node that cannot work in a stage (no view vector, no `dFdx` in a vertex shader) with a message naming both stages.

## A sampler with nothing in it is black, not neutral
Files: `src/lib/shaderTextures.js:95`
- An unpicked Texture node emits opaque white (no sampler); an unresolved hash holds a 1x1 white placeholder. Why: three's empty texture samples to zero, which blackens albedo before a pick and for a late joiner still pulling.

## A graph document without node positions crashes xyflow on mount
Files: `src/lib/shaderGraph.js:196` (`normalizeShaderGraph`)
- Fill `node.position` at normalize time on a deterministic grid. Why: xyflow dereferences it while adopting nodes (documents from code, a peer or a tool lack it), and a deterministic grid keeps peers byte-identical.

## A type check cannot tell a shader-driven material from its base
Files: none (general rule)
- The injected material is a clone, so both read `MeshStandardMaterial`. Measure identity.

## A constant in a shader graph must be a Float node
Files: `src/lib/shaderGraph.js`
- Arithmetic nodes take operands from sockets and have no params: authored `{b: 0.5}` node data is silently ignored.
