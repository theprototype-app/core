# Explorer, preview windows, sessions, shared library, rooms: suite rules

Rules for `explorer*`, `file-preview`, `preview-animation`, `model-preview-controls`, `sessions-packs`, `save-as-formats`, `shared-library`, `window-header-ranking`, `tab-group-*`, `scene-isolation`, `scene-rooms*` and `peer-ice-config`. Harness-wide rules (the 480s cap, dialogs, test hooks) are in `tests/e2e/CLAUDE.md`.

## Explorer grid, rows and drags

- **A list row must carry `.explorer-card`.** Without it the row is background to `#explorer-grid`'s handlers: the click selects it and `gridBackgroundClick` deselects it in the same gesture.
- **Aim the grid background right-click below the last row, clear of the Controls HUD, inside the measured box.** The HUD takes the middle-bottom, the header row has its own menu, and a point past the grid's height resolves to `<html>`.
- **Give a card you intend to click its own folder.** In a full grid it lands under the Controls HUD; alone it renders top-left.
- **`row.click()` hits the row's centre, which in a dense row is an action button.** In the sessions list that was Load, which replaced the scene. Aim at a neutral child of the row.
- **A synthesized HTML5 drag uses one `DataTransfer` for `dragstart`, `dragover` and `drop`.** The payload the app wrote is then readable from it; `explorer-drag-fixes` proves the whole selection travelled that way.
- **Split a synthesized drag into two `evaluate` calls when the drop target only renders after `dragstart`.** Svelte has not flushed inside one evaluate; stash the `DataTransfer` on `window` between them.
- **A drop-band position check asserts the scroll first.** Check `scrollTop > 100` before asserting the band is in the visible box, or it passes trivially at the top.
- **Read both halves of a toggle at the same moment.** Reading Thumbnails armed, then List after switching, compares the accent with itself.
- **A suite that seeds a local pref names the key the store reads.** `deleteWithoutConfirm` reads `shared:deleteNoConfirm`; grep the store for the literal.
- **A folder-structure check needs a nested fixture and asserts the property.** Assert three distinct indents, not three named rows: the sort order can reshuffle rows.
- **A bin fixture stamps its own owner ids.** `meAsOwner` records whatever `peer.id` holds, so deletions seeded just after load are unattributed rows.
- **A replace-versus-merge check seeds a stray file first and asserts it gone.** Every other file exists in both answers.
- **A selection-payload check needs the world it must exclude.** Author a sky, gravity and a scene-level flow node into the fixture, or "nothing else leaked" cannot fail.

## Preview windows

- **Pixel checks on `ModelPreview` live in `model-preview-controls`, not at the end of `file-preview`.** Each preview takes a WebGL context; late in a long suite a new one is refused and a correct build shows a blank frame with no page error. `h.freshReload` does not cure it.
- **A frame-size check carries an absolute floor, on the premise too.** A real render of the fixture is about 60 to 70 KB and under 20 KB is blank; a ratio over two blank frames passes.
- **Read a WebGL canvas with `locator.screenshot()`.** `drawImage` from it is blank without `preserveDrawingBuffer`.
- **Ask for pixels to prove a context survived.** `canvas.width` and the element count both survive a context teardown.
- **A "did the pose change" shot is of the canvas, compared with `h.frameDelta`.** `#preview-body` includes the transport's frame counter, and byte equality fails on a few edge pixels.
- **Use a torus knot for rotation checks.** A box's silhouette repeats every 90 degrees.
- **A held key is a `KeyboardEvent` with `repeat: true`.** Playwright's `keyboard.down` does not auto-repeat; `preview-animation` dispatches the events.
- **The animation fixture must reach the reported frame.** The stepper regression carries a 180-frame clip because the fault began at frame 123.
- **Scope `#audio-volume` and `#audio-loop` by an ancestor.** The preview window's player and the Explorer's inline one share ids; use `[data-preview-id]`, `#image-preview-window` or `#inline-audio`.
- **A "compact face" absence check asserts its container in the same check.** `#inline-audio #audio-loop` counts 0 when `#inline-audio` is missing altogether.
- **In a cascade of overlapping windows, click with `page.mouse` after an `elementFromPoint` assertion.** Playwright's stable check can refuse a reachable element, and the assertion also catches a wrong aim.
- **Assert click-through and transparency by outcome.** `getComputedStyle(body).pointerEvents` reads `none` and `opacity` reads 0.4 while the click still lands on the window; ask what `elementFromPoint` names and what the composited backgrounds are.
- **Re-derive toggle state before measuring.** In a chain of toggles an extra "stop it first" click starts the thing and hides the element under test.

## Sessions, mounts, save formats

- **Wait on the volume list with `h.eventually`, never a fixed sleep.** `mountVolume` is three awaits deep.
- **`h.eventually` returns the check, not the value.** Call the reader again for the value.
- **A serializer check is a round trip that asserts the bytes.** A Blob stringifies to `{}`; row counts match on both sides while every file is empty.
- **Movement checks hold keys and run a control leg first.** Movement accumulates per frame, so a tap reads zero; prove bare `e` moves the camera before trusting a "does not move" zero.

## Shared library (two peers)

- **Park auto-download through its setting before asserting "the peer does not hold it".** `autoDownload` is on by default and fetches the file first. Use the setting, not a test-only door.
- **A ledger or aggregate check starts from an empty ledger.** The run's own transfers skew the percentage.
- **Wait for the `'peer'` adoption mark with `h.eventually`.** A debounced sweep applies it after the item appears.
- **`openedPeers` is a Set.** `.length` is undefined, so a "connected" premise built on it is always false; use `.size`.
- **Open a toggle-shaped pane idempotently.** Look for the pane first; a blind click closes what an earlier section opened.
- **For a twice-rendered component, assert the visible outcome, not the `$bindable` prop.** Only the instance that binds is two-way; the other writes a local copy no store read shows.
- **When the bug was a missing dependency, compute old and new readings in-page and guard on what is observable.** For the purge both readings return `false` once the bytes are gone; the guards are the dimmed row and the menu without Restore.

## Window headers and tab groups

- **Compare the strip's rect with the active window's rect.** Overflow, wrap and height metrics are all clean for a window that is in the wrong place.
- **Set `flowDocked`, reload, then drive.** `Flow.svelte` reads it at component init; a suite leaning on a leftover value passes only on its second run.
- **Count the group's members.** A third tab raises the floor about 96px and hides a two-member break.
- **Assert the compared window is not a member of the group.** A strip-versus-window z check passes for the wrong reason against its own member.
- **Split a suite whose merges and tears leave later sections unstageable.** That is why `tab-group-geometry` is separate from `tab-group-stacking`.
- **Sample right after the state change as well as after settling.** A hidden element measures zero, so a settled read misses a transient break.
- **Take a clipped `page.screenshot` when metrics are clean and the report says broken.** Overlapping content inside a narrow member does not show in `scrollWidth` or header height.
- **A new suite file needs CRLF.** The Write tool emits LF; `split('\r\n')` returning one element is the tell.

## Scene isolation, rooms and peers

- **Prove the send gate and the receive guard separately.** Delete the type from the receiver's `ROOM_SCOPED` (the test facade's `peerScenes.ROOM_SCOPED`, a mutable Set) and send a real message: nothing arriving proves the gate. Then send raw on `connections[id].send(...)`: the guard must drop it.
- **Choose who dials by who must publish.** `h.connect(B, A)` makes A the session writer, and a joiner's raw manifest publishes do not replicate.
- **Rule out signaling before blaming a room gate.** A missing manifest, empty `peerScenes` and a false `requestAsset` look the same; re-run with `PEER_CONFIG` at the self-hosted box.
- **When `PEER_CONFIG` makes a two-peer red vanish, diff the two configs.** A TURN entry with an empty credential makes Chromium throw in the `RTCPeerConnection` constructor while signaling still works.
- **Let the browser be the oracle.** `peer-ice-config` passes the app's options to a real `new RTCPeerConnection(...)` and asserts it constructs.
- **A suite on a `.app` hostname cannot see a localhost-only branch.** `peerServer` branches on `isLocalDev`; check for a hostname branch when a report reproduces only on a dev server.
