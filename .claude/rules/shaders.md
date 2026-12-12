---
paths:
  - "src/lib/shader*.js"
  - "src/lib/postGraphs.js"
  - "src/lib/postGraphPresets.js"
  - "src/lib/postBackends.js"
  - "src/lib/ai/lookTools.js"
  - "src/components/editors/Shader*.svelte"
  - "src/components/editors/nodes/Shader*.svelte"
---
# Shaders: rules

Shader graph documents, the graph compiler and its backends, own GLSL and its hang guard, post graphs, the Shader editor.

## Backends and fallback
- **Keep `inject` the document default.** It patches three's own shader, so it is the only backend that tracks a scene's light set; `shaderfrog` works with shadows only through `fixShaderfrogArrayVaryings`. (`shaderBackends.js`: `INJECT_SHADER_BACKEND`; `vite.config.ts`)
- **Inject each tap where its inputs exist.** Opacity goes ahead of `<alphatest_fragment>` and sets `transparent = true` on the clone; normal after `<normal_fragment_begin>` declared it; ao after `<lights_fragment_end>` so `reflectedLight` exists. A body placed before `<normal_fragment_begin>` reads the varying `vNormal`, because three's shaded `normal` does not exist yet. (`shaderBackends.js`)
- **Fall back in the registry lookup, never in the module-disable path.** A peer that never had the module receives the same document and cannot act on a refusal. Stamp what it fell back from and keep the document's original key so re-enabling restores the intent. Post has its own registry (`postBackends`: its output is an `Effect`, not a material); keep the two apart. (`shaderBackends.js`: `compileShaderGraph`, `shaderBackendFallback`; `postBackends.js`: `compilePostShader`, `fellBackFrom`)
- **Do not compile once and share or clone the result across objects.** Each object's own `base.clone()` keeps its base colour, and `customProgramCacheKey` (it hashes both stages) already dedupes the programs. (`shaderGraph.js`: `applyMaterial`)

## Compiler and catalog
- **Do not fork the compiler for post.** `createCompiler(graph, outputType)` serves surface and post graphs; the post domain plugs in through `registerPostDomain` and differs only in inputs and terminal. (`shaderCompile.js`, `shaderGraph.js`, `postGraphs.js`)
- **A multi-output def declares `nativeType`.** There is one temp per node and the swizzled outputs read it; typed by the first output wired, a Texture read through `.a` emits `float t = texture2D(...)`, an error that depends on edge order. (`shaderCatalog.js`)
- **Translate stage defaults in the central table, not per socket.** `vUv` is an `out` in the vertex stage, so a vertex body reading it compiles and samples nothing. A def that cannot work in a stage declares `stages` and is refused with a message. (`shaderCompile.js`: `VERTEX_EQUIVALENT`)
- **A graph reading UV sets `USE_UV` in the defines.** three's varyings are conditional; `vUv` is not declared on an untextured material. (`shaderCompile.js`)
- **A uniform's value is the runtime form, not the authored one.** Convert colours sRGB to linear (a hex string handed to three throws in the render loop every frame); a sampler starts `null` with the asset reference beside it. (`shaderCompile.js`)
- **Every catalog node needs a `doc` line in `DOCS`.** Suite `shader-node-docs` fails without one. Constants are Float nodes: arithmetic nodes read sockets only, so authored node data like `{b: 0.5}` is silently ignored. (`shaderCatalog.js`)

## Documents, sync and textures
- **Write a graph only through `setShaderGraphFor`.** It is the single write path (`silent` is for the applier). (`shaderGraph.js`)
- **Nothing in history's import subtree may reach `shaderSync`.** Its module body calls `registerHistoryKind`. (`shaderSync.js`)
- **Adding a node type needs no new message.** A peer that does not know the type keeps the object's own material and shows "Unknown node type"; keep that path free of console errors.
- **Fill `node.position` at normalize time on a deterministic grid.** xyflow dereferences it on mount (documents from code, a peer or a tool lack it), and a deterministic grid keeps peers byte-identical. (`shaderGraph.js`: `normalizeShaderGraph`)
- **Detach deletes the object's own graph document.** With the document left, the reconcile (there for late joiners) re-installs it. An object driven by the scene default gets an explanation, not a button. (`shaderGraph.js`: `detachFrom`, `reconcileShaderGraphs`)
- **Poke the scene after installing a material.** THREE trees are not reactive, so the Inspector's shader notice sees nothing otherwise; the same holds for any module keeping scene state in a Map. (`shaderGraph.js`: `applyMaterial`, `pokeScene`)
- **Tell a shader-driven material from its base by identity, not type.** The injected material is a clone of the same class.
- **Textures are Explorer content hashes, never embedded dataURLs.** A graph document replicates whole on every edit, so an embedded image would be re-sent on each slider nudge. (`shaderTextures.js`)
- **An empty sampler must read white.** three's empty texture samples to zero, so an unpicked Texture node emits opaque white and an unresolved hash holds a 1x1 white placeholder; otherwise a late joiner sees black while the pull runs. Wrap stays repeat (Tiling and Panner leave 0..1). (`shaderTextures.js`, `shaderCatalog.js`)

## Own GLSL and the hang guard
- **Keep the static gate complete.** GLSL ES has no recursion, so loops are the only way to hang: `while`/`do` are refused, `for` counts to a constant, the expression node refuses `;`, braces and `#`. (`shaderCode.js`: `checkShaderCode`, `glslExpressionProblem`)
- **The worker probe loses its context on exit.** Browsers shed the oldest context past about 16, and that is the scene's. Its clock starts when the worker holds the text, not at module boot. (`shaderCodeProbe.worker.js`)
- **Poll the first-frame fence on a timer, not rAF.** rAF does not run in XR. (`shaderCodeGuard.js`)
- **Write the journal before a GPU can run the hash.** That is what makes a crash count at the next boot. (`shaderCodeGuard.js`)
- **Verdicts belong to the device.** Never store them in the document or send them on the wire. Test seam: `shaderCodeGuardForTest`.

## Driver compile before an app's shader is kept
- **Write only a program that compiled in the sandbox.** A refused graph never reaches the wire, so every peer keeps what it had. An edit that only moves values (`programSignature`) compiles nothing. (`lookTools.js`: `checkBeforeKeep`; `shaderGraph.js`: `candidateMaterial`)
- **The post check calls `pass.recompile()`.** A composer builds the merged shader only at first render; without it the check compiles an empty program and passes everything. (`postBackends.js`: `effectPassMaterialFor`)
- **A late verdict that changes what the chain holds goes into the kind's `signature`.** The chain rebuilds only when `postStackSignature` changes; a store poke alone leaves the refused program live on the receiving tab. (`postGraphs.js`: `checkDriver`; `scenePost.js`)
- **App code stays stricter than the person's and paced.** No `#`, no `precision`, a size cap per stage (`appCodeProblems`), and `takeAppCompile` limits driver compiles per app per minute. With no renderer, free GLSL is refused.
- Suites: unit `shaders108`, `postGraphDriver`; e2e `connector-shaders-108`. Test seam: `shaderSandboxForTest`.

## Shader editor UI
- **No dock-only exception for the Shader editor.** All dock views undock and drag out the same way. (`ShaderEditor.svelte`: `shaderDocked`, `dockModeArm`)
- **Never wrap the texture or vector picker in the card's `<label>`.** A nested label double-fires the click.
- **Portal the picker's hover card to body and anchor it by `bottom`.** xyflow transforms its pane, so `position: fixed` inside it is wrong; the editor is a bottom dock, so the card grows upward. (`ShaderTexturePicker.svelte`)
- **Hide the material editors while the selection is shader-driven.** They would write to the clone the next recompile discards.
