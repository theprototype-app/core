---
paths:
  - "src/lib/agent/confirmCore.js"
  - "src/lib/agent/confirmGate.js"
  - "src/lib/agent/trustCore.js"
  - "src/lib/agent/planCore.js"
  - "src/lib/ai/planTurn.js"
  - "src/lib/ai/showGrants.js"
  - "src/lib/ai/personAsk.js"
  - "src/lib/ai/allowAll.js"
  - "src/lib/ai/prefsCore.js"
  - "src/lib/ai/prefsTool.js"
  - "src/components/menu/AllowAllCard.svelte"
  - "tests/unit/askOwnerStatic.test.js"
  - "tests/unit/trustDuration*.test.js"
---
# AI consent: rules

Scope: the questions an AI app or invited agent must put to a person, the grants that answer them, and what no answer can grant. Any change here needs a security review.

## Identity and who may grant
- **Pass the call's own identity to every ask.** Every `askPerson`, `askKnown`, `gateScenewide` and `gateQuality` call passes `ctx.owner` / `callerOf(opts)`, so an answer belongs to the app that asked and to no other. `tests/unit/askOwnerStatic.test.js` fails on a call without one; an `ALLOWLIST` entry must say why the call is the person's own assistant, and a stale entry fails too. (`confirmCore.js`: `callerOf`)
- **Only the person's own buttons write a grant.** No tool arg, wire field or flag from an agent may stand in for a press; a re-run after a press goes through state only the app creates. (`confirmGate.js`, `tools.js`: `pressedDeletes`)
- **Take a look kind from the tool, never from a field.** `LOOK_KIND_OF_TOOL` is the only table (sky, light, post, bake, preset); a peer `kind` that disagrees with its tool is refused. Tools outside the table ask on every call. (`confirmCore.js`: `lookKindOf`)
- **Refused surfaces are not kinds.** Sign-in, account, settings, consent, publishing, connected apps and payment have no kind, so no answer can grant them. Do not add one.
- **Always is for a named app only.** An unnamed app gets no Always button and a stored Always for one does not count. A guest's grant is session only and is dropped when the guest leaves. (`showGrants.js`: `grantGuest`, `dropGuest`)
- **Key answers per connection for an unnamed app.** Every unnamed app shows the same name, so `answerKey(kind, by, owner)` adds the call's owner; a named app is one app on every connection. A new per-app answer follows this shape. Guard: `perConnection857`.
- **Same call, same open question.** A repeat call with the same `askKey`, route, app and prompt returns the open question (`reused: true`); different args are a new question, so an old closure never applies new args. (`confirmCore.js`: `askKey`)
- **Consent UI is never readable or pressable by an agent.** Consent cards and the trust block carry `data-tree-skip`; keep it on any new consent surface. Tool texts never say needsConfirm or confirmId. (`AllowAllCard.svelte`, `ChatActivity.svelte`)

## Grant storage
- **Store the kinds an answer named, never a blanket yes.** `show:grants` is `{app: kind[]}`, so a kind added later is asked on its own even after an older combined grant. Guards: `history107b`, `grantsRead108`. (`showGrants.js`: `GRANT_KINDS`)
- **Give a new kind its own question.** `read`, `prefs`, undo, play, press and assistant each ask alone, never inside show's combined question and never under "Allow everything". (`showTool.js`: `gateReadKind`, `gatePrefsKind`)
- **Keep the old-key migration at panel, camera, code.** `OLD_KINDS` must not grow, so no legacy key can grant a later kind. (`showGrants.js`)
- **Revoking a covered kind takes `all` back.** `revokeGrant` of panel, camera, code or prefs also ends that app's `all` grant. (`showGrants.js`: `ALL_COVERED_KINDS`)
- **Secret fields stay "(hidden)" whatever is granted.** (`uiTreeCore.js`)

## Plans, turns and mass delete
- **A plan changes nothing and the host alone answers it.** On an agent page the plan goes to the host's card through `gateScenewide(..., {hostOnly: true})`, never to admins; no host means refused. Guards: `agentPlan102b`, e2e `agent-plan-102b`. (`planTurn.js`)
- **Show the scene's own names on the card.** `delete` and `hide` are uuids; the card and `planSummary` use the scene's names (never the agent's words) and lead with every count so the length cut cannot hide one. (`planCore.js`)
- **Count removals by effect, per caller.** An agent removes at most `PLAN_DELETE_N` objects between two presses: `treeCount` counts everything inside, and `outOfSight` rows of `update_objects` count like deletes. The count never refills by time. Past it, and for `clear_scene` of a non-empty scene, `pressGate` asks. (`planCore.js`, `planTurn.js`)
- **A press runs the args the card showed.** An OK'd plan covers only the uuids it lists, each once, and clear once, for `PLAN_COVER_MS`.
- **Undo of a turn is a checkpoint restore.** `history` undo with no count goes through `checkpointTool`: with other people present the host is asked. (`assistTools.js`)

## Device preferences and "Allow everything"
- **The preference allow-list is data, reviewed row by row.** A row needs a line in both `PREFS` and `PREF_BINDINGS` and a hand-written row in `tests/unit/prefs110.test.js`, plus a security read before it lands. A name outside the list is refused. (`prefsCore.js`, `prefsTool.js`)
- **Never rows are refused without a question.** `neverSurface` refuses privacy, safety, consent and permission answers, sign-in, account, AI keys, connection, connected apps, sharing, publishing and payment. Settings is never opened or read for it.
- **Ask for preferences in one place.** `gatePrefsKind` is the only ask; `set_quality` uses it through `gateQuality`. Do not bring back `confirmGate.gateDevice`. A No stays a No for the session, changes are paced by `PREFS_PER_MINUTE`, and busy hands refuse.
- **"Allow everything" stays behind its flag, off by default.** It covers show's panel, camera and code plus the ask-once rows (`askOnceRows`); never the never or prepare rows, nor kinds with their own question. A row added after an Always asks once (`ALLOW_ALL_OPEN`). The tool listing does not name it. Guards: `allowAll114`, `allowAll114Review`, e2e `connector-allow-all-114`. (`allowAll.js`)
- **Write the answer at the press, inside the question's life.** A Revoke before the app reads it then holds. One card at a time, never replaced in place; a disconnect takes it down. (`personAsk.js`: `present`, `withdrawPersonQuestion`)
- **Guide marks are a switch, not a grant.** No answer, Allow everything or Revoke all touches `show:marks`. Call `marksGate(by, 'draw')` only after every check passed, so a refused call never spends the first-use toast. (`showTool.js`)
- **Register both gates on every `inspect {action: "tree"}` and `show {action: "point"}` call.** A test reset then cannot leave a real call ungated. A mark anchors on a control only through `controlResolver`, on an id a read on this page issued. (`personTools.js`, `uiTree.js`)

## Host trust for invited agents
- **Trust is decided in the host's tab from the host's own facts.** `trust.allows(from, data.tool)` runs only when this tab is the host and `admittedAgent(from)` holds. The request carries no trust field, and the strict `agentconfirmreq` / `agentconfirmans` rows in `wireValidate.js` drop one. Guards: `trustDurationGate`, e2e `trust-duration-114`. (`confirmGate.js`: `handleConfirmRelay`)
- **Keep `trustCore.js` pure and failing closed.** A missing record or invite id, an unknown tool, level or duration, or an unreadable clock all mean ask. Guard: `trustDuration`.
- **Never widen what trust covers without review.** `TRUST_ALL_TOOLS` is a fixed table. `history` (undo, plans, mass delete), the relay, Chat and reference-image questions are never covered.
- **Wide level and invite scope are never on a card.** They are set only from the host's Activity row. A per-invite grant has no task duration and a dead invite covers nothing.
- **Grants are page memory.** A reload means ask for everyone. A task grant ignores the agent's own "done". Stop ends task grants (`haltAgent` calls `trustStopped`), Revoke all ends everything, and an ended per-agent grant pins that agent at ask.
