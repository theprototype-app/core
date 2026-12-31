# Game kit: rules

The game kit (`api.kit`): one replicated document, its authority, the pieces and their nodes.

## One document, one authority
- **Only the authority writes the kit document.** `{rev, at, by, rids, slices}` is latest-wins on the session-clock `at`. `pickAuthority` picks the host, else the physics initiator, else the smallest open peer id. (`authority.js`)
- **An action on any other peer is a `kitreq` the authority applies once.** The request id sits in a bounded `rids` window, the request is re-sent until a document acknowledges it, and the next authority adopts it when the host leaves. (`core.js`: `RID_WINDOW`, `RESEND_MS`)
- **A permission is asked of `ctx.sender` (the connection a request came on), never of `ctx.from` (a request may honestly name another player).** (`core.js`: `ctxFor`)
- **A scene clear resets the kit on every peer, stamped fresh.** A stale handshake document must lose.
- **Derive timers (an intro, a limit, a respawn) from document stamps.** The authority's tick turns them into ops; a local timer drifts between peers and dies with its peer. (`runtime.js`: `tickKit`)

## Events
- **Events (`ev` on the `kit` message) fire every peer's listeners; the node pulse fires only where the event was witnessed.** (`entityApp.js`: `fireModuleTrigger`)
- **A spec call marked `local: true` stays on its peer.** (`core.js`: `emitLocal`)

## Specs and nodes
- **Write one spec per piece (`<piece>.spec.js`); do not hand-write the api or the nodes.** The spec generates `api.kit.<piece>` (`kitApi`) and the node group (`kitNodeItems`, type `kit-<piece>-<name>`). `tracked` extras and `owned` calls journal their teardown. (`spec.js`)
- **A kit action node acts on its stamp edge with request id `node:<id>:<stamp>`.** A press seen by every peer is then one change. (`nodes.js`; `core.js`: `runNodeAction`)
- **An unwired object input on a kit node means the graph's owner.**

## Pieces
- **Lay `rules` (reach, jump, bounds) over the scene play block in `resolvePlaySettings`.** Every grab path and the VR teleport and jump then obey them. (`src/lib/playSettings.js`)
- **Ask `kitCheckGrab` before a grab.** It is reach plus game vetoes, asked by the play interaction and the VR grip. (`runtime.js`)
- **`round` drives and adopts core's gameState.** Do not keep a second round state beside it. (`round.js`)
- **Count a `kit.round` number change only once the kit document is real (`rev > 0`).** A lowest-id joiner otherwise reads the session's round arriving as a new round and clears the wave. (`entityHub.js`)

## Proof
- **Prove a kit rule in the logic sim first.** `tests/unit/sim/logicSim.js` runs fake peers on a fake clock over an in-memory wire that passes every message through the real `validateWireMessage`; a refusal fails the sim.
- Suites: unit `sim/*`; e2e `kit-core`, `towers-levels`, `game-towers`.
