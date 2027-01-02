# Suites for modules outside this repo: rules

Core suites that need a module shipped from the separate modules repository, and what stays covered in core when a mechanic moves out.

## Installing a module in a suite

```js
if (!require('fs').existsSync(h.moduleZipPath('dungeon'))) {
	h.fixtureMissing('dungeon.zip not built (npm run pack -- --all in the modules checkout)');
	return;
}
await h.installModule(A, 'dungeon');
await h.installModule(B, 'dungeon');
```

- **Install the module on every peer, including the late joiner.** A peer without it cannot rebuild from the replicated `{seed, params}`: determinism is the netcode, so the state sync alone is not enough (`dungeon`, `dungeon-play`).
- **A missing zip is `h.fixtureMissing`, never a quiet skip.** A suite that returns early has proved nothing, so it exits 2 (red). `check:e2e` flags a SKIP line followed by a clean return.
- **Zips come from the sibling modules checkout, or from `MODULES_REPO`.** `h.moduleZipPath(id)` resolves it; `npm run pack -- --all` in that checkout builds them.
- **Use a fresh browser context per run.** Installed user modules persist in storage.
- **Match the User tab as `getByRole('tab', { name: /^User/ })`.** Its accessible name carries a count, and it is a tab, not a button: an exact or button-role query never matches.

## When a mechanic leaves core

- **The core primitives under it still need core suites.** The collectible chain survives as the fixture `h.makeCollectibleChains(peer, uuids, opts)`: it returns `chains[].ids` so a check reads latch state straight from `flowValues`.
- **Derive counts from the latches, filtered against the live graph.** After a wipe or a scene travel the old chains must drop out of the total, or a later section inflates (`game-presence`, `peer-variables`, `game-loop-v3`).
- **Flip a removed UI to its counterfactual instead of deleting the section.** Assert core no longer exposes the piece (`sdk-game-seams`); the check fails loudly if it comes back.
- **Assert the module-facing seam in core, the real click in the module repository.** An inline `initModules` module has no card in the Modules manager, so a button query waits out its timeout: core calls the registered entry's own action.

## A module with no committed suite

- **Drive it through the real install path, then assert its scene-root group and behaviour.**
- **Simulate a peer's ops with `moduleSDK.applyModuleMessage({ type: 'module', moduleId, ... })`.** It is the real applier path and needs no second page.
