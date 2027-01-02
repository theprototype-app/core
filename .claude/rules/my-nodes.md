---
paths:
  - "src/lib/nodes/library/libraryEdit.js"
  - "src/lib/nodes/library/libraryCatalog.js"
  - "src/lib/nodes/library/nodeLibrary.js"
  - "src/lib/nodes/library/libraryState.js"
  - "tests/unit/myNodesLibrary.test.js"
  - "tests/unit/myNodesRemove.test.js"
  - "tests/e2e/my-nodes.test.cjs"
---
# My nodes: rules

Scope: a person's own saved nodes (`mine/<name>@<version>`), kept in their account through a cloud plugin, and the scene library that carries a copy. The plugin seam: `open-core.md`.

## The seam and the rows
- **Core never learns where the rows live.** `myNodesProvider` is null without a plugin or a sign-in, and anything lacking `list` and `save` reads as null. (`cloudHooks.js`: `setMyNodesProvider`)
- **Re-check every account row.** Parse and hash the text here, drop a row that does not read or is not `mine/`, and keep the count and size caps. (`libraryCatalog.js`: `setMineRows`)
- **A failed or signed-out read never blanks the palette wrongly.** Signed out clears the rows; a failed read keeps the last ones and returns `error`. (`libraryEdit.js`: `myNodesLibrary`)
- **Treat newer provider methods as optional.** An older plugin may lack `remove` or `removeOld`, or answer nothing, so count what the account no longer lists and never claim a removal that did not happen. (`libraryEdit.js`: `removeFromMyNodes`)

## Scene copies
- **The scene is the authority: an instance pins a hash and holds no code.** A peer runs the text the save carries, so it works without the account. (`nodeLibrary.js`: `verifyEmbed`)
- **A node whose copy does not verify does not run, and its card says why.** The rest of the graph runs. (`nodeLibrary.js`: `EMBED_REASON`)
- **Never swap another person's node of the same name for yours.** Two accounts can share a `mine/` name and version, so import refuses a differing copy and update only re-pins your own saved texts. (`libraryCatalog.js`: `planImport`, `updatable`, `planLibraryUpdate`)
- **Import and update are one undoable, synced edit.** Embed the text, then call `shareLibrary()` so every peer holds it. (`libraryEdit.js`: `importLibraryNodeNow`, `updateLibrary`)

## Save and remove
- **Saving adds a version and never overwrites one.** Read the account fresh first, then 1.0.0 or the next patch; the same text saves nothing. (`libraryEdit.js`: `planMyNodeSave`; `libraryCatalog.js`: `planMineSave`)
- **A library node is not yours to save.** Only a scene's own `node({...})` text, or a `mine/` one. (`libraryCatalog.js`: `planMineSave`)
- **Remove exactly what the person was shown, on the same account.** Pass the plan as `expect`; a changed version list or another sign-in refuses. (`libraryEdit.js`: `removeFromMyNodes`)

## AI
- **Save and remove are prepare only.** The call puts a card on the person's screen and only their press writes; no trust level, Always or Bypass answers it, and the card carries `data-tree-skip`. (`ai/flowTools.js`: `saveToMyNodesTool`, `removeFromMyNodesTool`)
- **A card belongs to one caller and one account.** Another caller cannot read it, and it expires on sign-out, account change or timeout. (`ai/flowTools.js`: `mineAnswerClose`)
- **Offering a node is not a scene edit.** It holds no turn or batch; a new My nodes argument on `update_flow_nodes` joins that exception. (`agent/agentCore.js`: `mineOnly`)
