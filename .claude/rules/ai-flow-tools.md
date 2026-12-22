---
paths:
  - "src/lib/ai/flowTools.js"
  - "src/lib/ai/flowEditCore.js"
  - "src/lib/ai/hudTools.js"
  - "src/lib/ai/hudToolsCore.js"
---
# AI flow tools: rules

AI tools that edit the node editors (flow graph, shader graph), drive the flow debugger and edit the HUD.

## Flow graph edits
- **Write only what the editor's own commit functions write.** The hand actions (disconnect, move, tidy, group, ungroup, note) add no wire message and no history kind: nodecreate / nodedelete / edgedelete / nodedata / nodemove plus the matching `flownodes` entry, inside the call's batch, so one call is one undo step and an older peer still applies it. (`flowTools.js`; e2e `connector-nodes-107b`)
- **Refuse the structural ops while another person holds the flow.** Disconnect, move, tidy, group and ungroup follow the editor's own hold rule; updates and remove deliberately skip that check, so do not add it there. (`flowTools.js`: `flowHolderOf`)
- **Name a wire in the graph text's own words.** `disconnect` takes `"a.out -> b.in"` or an edge id; no handle means every wire from a to b, and `out` / `in` must also match an edge that stores no handle (the default socket). (`flowEditCore.js`)
- **Accept data `muted` / `collapsed` on any node.** They are editor flags, valid even when the node does not carry them yet; a filter that keeps only already-set keys drops them. (`flowEditCore.js`: `EDITOR_FLAGS`)
- **Do not promise a pixel-equal tidy.** `tidy` runs `layeredLayout` headless with the sizes xyflow measured into the graph, else the `cardSize` estimate, so with the editor closed the result is close to the editor's, never identical. A wire into a group member counts as a wire into the group's card. (`flowEditCore.js`: `cardSize`)
- **A wrong value refuses the whole node; an unknown key is only named.** `bad` keeps a node from being made or changed at all; `ignored` lists keys the type lacks, because older agents send extras. A slider's `min` / `max` never refuse: only `hardMin` / `hardMax` do. (`flowTools.js`: `buildNodeData`, `updateFlowNodes`; `nodeTypesCore.js`: `paramValue`; vitest `nodeValueChecks`)
- **A module's `validate` reasons are the author's text.** They go under `moduleReasons` with the note, never into `errors[]`. (`flowTools.js`: `askModule`)
- **Group members of one level only.** `group` is `makeGroup` plus the parent's `children` rewrite; mixing levels breaks the parent lists. `ungroup` leaves the members where they are.
- **Keep the pure half pure.** Graph maths lives in `flowEditCore.js` with no stores or DOM, so vitest `flowEditCore` can run it.

## Shader graph edits
- **Run shader edits through the same pure core, then compile, then write.** `edit_shader` disconnect / move / tidy use `applyGraphEdits` on the document, pass the usual compile check, and are written only through `setShaderGraphFor`. A direct write skips the compile check and the history entry. (`flowEditCore.js`: `applyGraphEdits`)

## Flow debugger
- **Keep `flow_debug` local.** It works on this tab's breakpoints and watches only: never node data, never sent to peers. (`flowTools.js`: `flowDebugTool`)
- **Never start Play from the debugger.** Step, resume and pause act only while the person's own Play runs, and ask nothing.
- **List a new read action in `personToolReads`.** `do: status` is a read; a read missing from that list is treated as an edit and is refused for look-only connections. (`personToolNames.js`: `personToolReads`)

## HUD edits
- **Write a HUD change through hudDocs' write path, in one gesture.** That path owns history and replication for HUD documents.
- **Arrange in stage rects, write back through each element's own anchor.** `arrange` computes in absolute 1280-wide stage rects; writing the rect directly would discard the element's anchor. (`hudToolsCore.js`: `planArrange`; vitest `hudNodes107b`)
- **Open the HUD Editor under show's panel kind.** `select_hud` goes through `gateShowKind` and then sets `hudEditorFocus`, which the editor's effect picks up; it never opens a window without that grant. (`hudTools.js`: `selectHudTool`)
