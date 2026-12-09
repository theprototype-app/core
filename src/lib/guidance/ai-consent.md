# ai-consent: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Look kinds: which scene-wide asks can be allowed past one call
Files: `src/lib/agent/confirmCore.js:80` (`LOOK_KIND_OF_TOOL`), `src/lib/agent/confirmGate.js:257` (`gateScenewide`), `src/lib/ai/showGrants.js:129` (`sessionAnswers`), `src/lib/ai/personAsk.js:176` (reuse of an open ask), `src/components/menu/settings/AssistantViewSettings.svelte:64` (Privacy rows)
- The policy is `agent/confirmCore.js`, the gate is `agent/confirmGate.js`, the grants are `ai/showGrants.js`, the person's own card is `ai/personAsk.js`, and the Settings > Privacy rows are `AssistantViewSettings.svelte`.
- Five scene-wide look kinds can be allowed past one call, per `LOOK_KIND_OF_TOOL`: set_sky is sky, set_light is light, set_post and create_post_graph are post, bake_light is bake, set_look_preset is preset.
- The kind comes from the tool, never from a field a caller or a peer sends. A peer's additive `kind` that disagrees with its tool is refused.
- The refused surfaces are not kinds, so no answer grants them.
- The scene-default shader, a checkpoint restore and set_quality keep asking on every call.
- Local route (the connector in the person's own tab) offers Allow, This session, Always and Deny. This session lasts the page lifetime and lives in `sessionAnswers`, the same store as show's This time. Always is for named apps only and is stored in `show:grants`.
- Only those DOM buttons write a grant.
- Guest route: the request carries additive `kind` and `who`. A newer host's card adds This session, kept in showGrants' `guestGrants` keyed by (kind, guest peer id). It is never Always, and it is dropped in `handleDisconnected`.
- Later questions of that kind from that guest are answered `allow + grant: 'session'` by the host's tab with no card.
- The asker waits `QUICK_ANSWER_MS` (3 s, ends on the answer) on its first call, so a standing grant applies in one call.
- A 1.84 host answers each card singly.
- Suites: unit `grants107b`, e2e `connector-grants-107b`.

## One card per open call, and status shows open questions
Files: `src/lib/agent/confirmCore.js:137` (`askKey`), `src/lib/agent/confirmGate.js:293` (`reused: true`), `src/lib/agent/confirmGate.js:208` (`openQuestions`), `src/lib/connector/dispatcher.js:378` (`access`)
- A fresh call with the same tool and args while its question is open returns that question (`reused: true`), in both gates. The match is the `askKey` (confirmId and wait excluded) plus route, app and prompt.
- Other args are a new question. Why: an old closure must never apply new args.
- status carries `access` (look-only or edit, from the call scope) and `openQuestions` (both gates' pending asks). Why: a lost confirmId is found, not asked again.

## Plan first: the plan card and who answers it
Files: `src/lib/agent/planCore.js:88` (`normalizePlan`), `src/lib/agent/planCore.js:156` (`planSummary`), `src/lib/ai/planTurn.js:101` (`hostOnly: true`), `src/lib/agent/confirmCore.js:41` (`hostOnly`)
- `agent/planCore.js` is pure; `ai/planTurn.js` holds the turn and the gates.
- `undo_last {plan: {request, add, change, hide, delete, clear, shots}}` changes nothing: it asks the person to answer the plan, read as one sentence (`say`).
- In the person's own tab the plan is asked through personAsk with OK, Change and No.
- On an agent page the plan goes to the host's relayed confirm-gate card (Allow, Deny) with no new wire. No host means refused. `gateScenewide(..., {hostOnly: true})` asks the host alone, never the admins.
- `delete` and `hide` are uuids. The card shows the scene's own names and counts for them, never the agent's words. What goes stands first and the request last.
- The relayed summary (`planSummary`) leads with every count. Why: the 160-char cut must not hide one.
- Tool texts never say needsConfirm or confirmId (consent fixture).
- This is the AI path.
- Suites: vitest `agentPlan102b`; e2e `agent-plan-102b` (agent package, host and agent page), `connector-plan-102b`.

## A turn is one undo
Files: `src/lib/ai/planTurn.js:29` (`TURN_TTL_MS`), `src/lib/agent/planCore.js:174` (`turnName`), `src/lib/ai/assistTools.js:221` (`checkpointTool`)
- OK opens a turn per caller owner. The turn is the recorder's checkpoint named `Before: <request>`.
- Plain `undo_last` (no count) restores that checkpoint through `checkpointTool`, so with other people present the host is asked, like any restore.
- The restore is all or nothing and takes back only that caller's lines.
- A turn ends at the next plan or after `TURN_TTL_MS`.

## Mass delete needs the person's press
Files: `src/lib/agent/planCore.js:16` (`PLAN_DELETE_N`), `src/lib/agent/planCore.js:191` (`treeCount`), `src/lib/agent/planCore.js:209` (`outOfSight`), `src/lib/ai/planTurn.js:288` (`pressGate`), `src/lib/ai/tools.js:1553` (`pressedDeletes` WeakSet)
- An agent removes at most `PLAN_DELETE_N` (10) objects on its own word between two presses, counted per caller owner over its calls.
- The count is by effect. `treeCount` is the object and everything inside it, so group then delete counts the members.
- `update_objects` rows that take an object out of view count like a delete. `outOfSight` means visible false, a scale under `SCALE_GONE`, or a move over `AWAY_M`.
- Past the limit, and for `clear_scene` with anything in the scene, `pressGate` asks on the call's own card (Delete, Hide or Clear, with "It has already removed N").
- A press runs that call with the args the card was shown for, and starts the count again.
- An OK'd plan covers only the uuids it lists, each once, and clear once, for `PLAN_COVER_MS` (10 min).
- The count never refills by time.
- The re-run after a press goes through a WeakSet of args objects that only tools.js makes, never a flag an agent could send.
- The gate reads a top-level confirmId only if it gave it (`pressAsks`). Why: a "scene" row's question stays the tool's.
- Known and not counted: reparenting under a hidden object, opacity 0, `at` and `snap` moves, code run by `run` or a behaviour.

## The read kind: consent for the interface tree
Files: `src/lib/ai/showGrants.js:29` (`GRANT_KINDS`), `src/lib/ai/showCore.js:146` (`KIND_WORDS`), `src/lib/ai/showTool.js:1519` (`gateReadKind`), `src/lib/ai/showGrants.js:31` (`OLD_KINDS`), `src/lib/ai/uiTreeCore.js:21` (`READ_KIND`)
- There is one first-use kind for reading the interface: `read` ("see the names and values of controls in your open panels"), listed in `showGrants.GRANT_KINDS` and `showCore.KIND_WORDS`, with the Privacy row "See the controls in my open panels".
- `showTool.gateReadKind` asks it on its own question (Always / This time / No per app, Always only for a named app), never inside show's combined question. Why: an older "Allow everything" (`{app: kind[]}` bytes saved by an older build) must never cover it.
- The old `show:allow:<kind>` migration is limited to panel / camera / code (`OLD_KINDS`), so no planted key can grant a later kind.
- A read moves nothing, so it has no pacing and no busy-hands refusal.
- Secret fields stay "(hidden)" whatever is granted (uiTreeCore).
- ui_tree is a read (`personToolReads`): a look-only connection may read once the person allowed it. point_at needs the edit scope, like show's marks.
- Suites: vitest `grantsRead108`; e2e `connector-grants-read-108` (one page, drawing paused: the older-grant proof row, the Privacy rows, the toast once, the switch).

## Guide marks switch: point_at and guide marks ask no question
Files: `src/lib/ai/showGrants.js:287` (`marksEnabled`), `src/lib/ai/showGrants.js:306` (`firstMarks`), `src/lib/ai/showTool.js:1547` (`marksGate`), `src/lib/ai/showTool.js:1232` (`MARKS_ENABLED`)
- Pointing asks no question: point_at's ring and the guide marks obey the per-app Guide marks switch, stored as `show:marks` = {app: {seen, off}} and reached through `marksEnabled` / `setMarksEnabled` / `marksApps`.
- The switch is on by default and is not a grant: no answer, no Allow everything and no Revoke all touches it.
- Settings > Privacy has a section "Guide marks": Claude is always listed, then every app that drew here.
- `showTool.marksGate(by, phase)` returns the refusal when the switch is off, else null.
- With phase 'draw' (every check passed, a ring or marks about to be drawn) the app's first time on this device shows the one-time toast "<app> can draw guide marks. Turn off in Settings > Privacy." (`firstMarks`). A refused call (a made-up id) must never spend that toast, so `marksGate(by, 'draw')` is called only once every check passed.
- `showTool.MARKS_ENABLED(app)` (= `marksEnabled`) is the gate for guide_marks; a test-only `MARKS_KIND = 'panel'` gate must not come back. guide_marks asks nothing; the busy-hands refusal and the 12-a-minute pacing stay, and `gateShowKind` carries no marks branch.

## Gates are registered on every call; a mark anchors only on an issued id
Files: `src/lib/ai/personTools.js:431` (`setReadGate`), `src/lib/ai/uiTree.js:686` (`controlResolver`), `src/lib/ai/uiTree.js:719` (`uiTreeDebug`), `src/lib/ai/uiTree.js:708` (`uiTreeResetForTest`), `src/lib/ai/guideMarksCore.js:64` (`normalizeMarks`)
- personTools registers both gates (`setReadGate(gateReadKind)`, `setPointGate(marksGate)`) on every ui_tree / point_at call. Why: a suite's `uiTreeResetForTest` then cannot leave a real call ungated.
- `uiTree.controlResolver` is the only way a guide mark anchors on a control: the id must be one a ui_tree read on this page issued, still in its panel, and not under a dialog or in the refused set.
- A `control` anchor in guide_marks installs `uiTree.controlResolver` before `normalizeMarks` runs.
- Suites reach an element by id through `uiTreeDebug().element(id)`.

## This device's preferences by tool: `show {action: "preference"}` and its allow-list
Files: `src/lib/ai/prefsCore.js:36` (`PREFS`), `src/lib/ai/prefsCore.js:328` (`neverSurface`), `src/lib/ai/prefsTool.js:39` (`PREF_BINDINGS`), `tests/unit/prefs110.test.js:43` (hand-written rows)
- `show {action: "preference", name, value}` is an existing tool with a new action and the field `value`; the connector and the in-app assistant behave the same.
- No name (or a group: quality | controls | gizmo | layout) lists the rows as a narrow answer (`{count, summary, items, more}`, at most 20 rows). Values appear only once the person has answered for this app.
- A name reads one row; name + value changes one.
- The allow-list is data: `ai/prefsCore.js` `PREFS` is a pure leaf of 20 rows (quality; 13 controls rows of Settings > Controls / Input; gizmo_style, gizmo_size; 4 layout rows of Settings > Interface).
- `ai/prefsTool.js` `PREF_BINDINGS` binds each row to its own store, written by hand. A unit test keeps the two lists equal.
- Nothing else is reachable: a name outside the list is refused with the list of names.
- `neverSurface` refuses, by name, privacy, safety, consent and permission answers, sign-in, account, AI keys, connection and connected apps, sharing, publishing and payment, with `never: true` and no question.
- The Settings dialog is never opened or read for this (ui_tree's refusal stays).
- `prefsCore.PREFS` is frozen by `prefs110.test.js` (20 names in the first form): a new row needs the reviewer's read before it lands, and a line in both `PREFS` and `PREF_BINDINGS`.
- prefsCore / prefsTool ride show's chunk: no new build file.
- Listing: the show brief gained one clause and set_quality's texts got shorter (127,171 to 127,057 bytes).

## The preferences question: asked once per app, in one place
Files: `src/lib/ai/showTool.js:1344` (`gatePrefsKind`), `src/lib/ai/showCore.js:146` (`KIND_WORDS`), `src/lib/ai/showGrants.js:29` (`GRANT_KINDS`), `src/lib/ai/lookTools.js:2080` (`gateQuality`), `src/lib/ai/prefsCore.js:15` (`PREFS_PER_MINUTE`)
- The ask is in one place: `showTool.gatePrefsKind` (kind `prefs`, in `showCore.KIND_WORDS`, last in `GRANT_KINDS`).
- It is its own question per app, with Always / This time / No. Always is offered only to a named app. The card names the first change.
- It is never show's combined question, and it is never covered by an older "Allow everything" (the same rule as the `read` kind).
- A No stays a No for the session.
- At most 10 applied changes a minute for all rows together (`PREFS_PER_MINUTE`).
- Busy hands refuse the change.
- Each applied change answers with `changed` (`preferences: [{name, before, after}]`, no objects) and leaves show's line with Back; `show {back}` undoes it too.
- `set_quality` (set_look {quality}) asks the same question through `lookTools.gateQuality` and has no Allow / Keep card of its own. Its notice with Undo and `restore` stay. An agent's own page applies without the question: it is its own device.
- `confirmGate.gateDevice` is removed: do not call it or bring it back.
- Settings > Privacy has the switch "Change this device's preferences" (`#show-allow-prefs`, Claude's Always) and a Revoke row for any other app or a This time.
- Suites: vitest `prefs110` (plus `perfQuality107b`, `lookTools85`, `uiState107`, `showScene`); e2e `connector-prefs-110` (two apps on the fake relay, the calls resolved through the agent package's connector listing), `connector-perf-107b` row 7 and `agent-diorama2` row 10 on the one question.

## "Allow everything": one question for the ask-once rows and show's kinds
Files: `src/lib/ai/allowAll.js:57` (`askOnceRows`), `src/lib/ai/showTool.js:1392` (`allowAllAction`), `src/lib/ai/showCore.js:242` (`ALLOW_ALL_WORDS`), `src/lib/ai/showCore.js:260` (`ALLOW_ALL_OPEN`), `src/lib/ai/showGrants.js:37` (`ALLOW_ALL_FLAG_KEY`)
- The feature is behind the flag `ai-allow-all`, off by default: localStorage `flag:ai-allow-all` = `on`. With the flag off, "all" is no preference.
- `show {action: "preference", name: "all"}` asks one question, through the `allowAll.js` leaf and `showTool.allowAllAction`.
- Buttons are This session / Always / No. Always is offered only to a named app: "an AI app" gets none, and a stored Always for one does not count.
- The grant is the `all` kind of showGrants. This session is this page's answers and ends when the connector leaves connected/reconnecting. Always is this app on this device.
- It covers show's panel / camera / code (`allowed()`), and the ask-once rows of prefsCore.PREFS by name (`askOnceRows`: a row with no `tier` is ask-once; `gatePrefsKind(..., row)`; set_quality passes `quality`).
- It never covers: never rows, prepare rows, the pace preset and camera speed, and the kinds with a question of their own (undo, play, press, read, assistant; dialog / chat / lock).
- The question's words are one table, `showCore.ALLOW_ALL_WORDS`, re-exported by allowAll and showGrants so Settings reads it through the grants chunk with no new build file.
- The two decided points are `ALLOW_ALL_OPEN`: `laterRowsAskOnce` (an Always keeps the rows it covered, stored as `show:all-rows`; a row added later asks once) and `overridesEarlierNo` (`saidNo()`: the grant overturns an earlier No for what it covers).
- After a No the app is not asked again on this page (`onAnswer` records it at the press).
- A confirm re-call without the name still reads its own question (`allAskIds`).
- The tool listing does not name `name all` (the flag is off as shipped and is a device's own). The preference list's note names it while the flag is on (`prefsTool` ctx `listMore`, showTool `ALL_LIST_NOTE`).
- Listing sizes: show's preference text got shorter (114,988 to 114,965 bytes), then 114,965 to 114,917 bytes without `name all`.
- Suites: vitest `allowAll114` (plus `uiState107`, which pins the new kind); e2e `connector-allow-all-114` (the case through the agent package's listing on the fake relay, the card with toasts in the drawer, Settings Revoke, a second app's No, the disconnect); agent `catalog.test` 114 rows.

## The "Allow everything" card and its life
Files: `src/components/menu/AllowAllCard.svelte:10` (`#allow-all-card`), `src/components/Menu.svelte:205` (`<AllowAllCard />`), `src/stores/appStore.js:1086` (`allowAllCard`), `src/lib/ai/personAsk.js:200` (`present`), `src/lib/ai/personAsk.js:99` (`withdrawPersonQuestion`)
- The question is on a card of its own: `AllowAllCard.svelte` beside `<Toasts />` in Menu.svelte, fed by the store `appStore.allowAllCard`, so boot pays for a store only.
- It is not a toast. Why: "Toasts in drawer only" and an open drawer hide toasts.
- `personAsk` has a `present` option: the card is shown instead of the toast, and `present` returns the function that takes the card down at the press or at the end of the question's life.
- The card is `data-tree-skip`: an agent never reads or presses a consent question.
- One card at a time: while a card is up another asker gets `busy` ("another question open", retryAfter 10); the same asker gets its own question back; a card is never replaced in place.
- The answer is written at the press (`onAnswer`), not when the app reads it: Settings lists it at once, and a Revoke before the read holds (the read then says `allowed: false, status: "ended"`).
- A disconnect takes an open card down (`personAsk.withdrawPersonQuestion`).
- A press counts only inside the question's life (`answer()` checks it).
- Suite: vitest `allowAll114Review`; e2e `connector-allow-all-114` sections 6 and 8.

## Grants in Settings > Privacy and what a revoke takes back
Files: `src/lib/ai/showGrants.js:233` (`revokeGrant`), `src/lib/ai/showGrants.js:40` (`ALL_COVERED_KINDS`), `src/lib/ai/showGrants.js:211` (`heldByAll`), `src/lib/ai/showGrants.js:198` (`grantsList`), `src/components/menu/settings/AssistantViewSettings.svelte:119` (`show-allow-` rows)
- The `all` grant is listed in Settings > Privacy as "<app>: preferences and screen without asking" with Revoke. In AssistantViewSettings, Claude's `all` Always is a row, not hidden behind a switch.
- A covered Settings switch ends it: `showGrants.revokeGrant` of panel / camera / code / prefs also takes `all` back for that app (`ALL_COVERED_KINDS`).
- Those four switches read On while `all` is held (`heldByAll`, only with the flag on).
- Settings lists an unnamed app's shown name once (`grantsList` folds the per-connection rows) and Revoke takes all of them.

## Person-question answers are per connection for an app with no name of its own
Files: `src/lib/ai/showTool.js:175` (`answerKey`), `src/lib/ai/historyTool.js:79` (`answerKey`), `src/lib/ai/playTool.js:49` (`answerKey`), `src/lib/connector/handover.js:283` (session No key), `src/lib/ai/showGrants.js:152` (`sessionAllowed`)
- Every unnamed app shows the same name, so its answers are kept per connection: `answerKey(kind, by, owner)` adds the call's owner for it. This holds for This time / This session / No of every showTool kind.
- The other person-questions follow the same rule: undo_last {press} (`historyTool.answerKey(by, owner)`), play_mode / press_game (`playTool.answerKey(kind, by, owner)`), and assistant_task's session No (`handover.js`: the key adds the asker).
- In `handover.js` the one-card slot `openAsk` stays per shown name.
- The look kinds' This session is per connection too: `showGrants.sessionAllowed / allowForSession(kind, app, connection)`, and `confirmGate` passes the call's owner.
- A named app is one app on every connection.
- The key's third part is the connection; `grantsList` folds it and `revokeGrant` takes it back.
- A new per-app page answer follows this shape.
- Suites: vitest `perConnection857`, rows in `play107b`, `handover108`, `grants107b`, `allowAll114`; agent `catalog.test` 114 row; e2e `connector-allow-all-114` sections 1 and 3.

## Host trust for invited agents: levels, durations, scope
Files: `src/lib/agent/trustCore.js:89` (`createTrust`), `src/lib/agent/trustCore.js:32` (`TRUST_ALL_TOOLS`), `src/lib/agent/trustCore.js:65` (`grantEnded`), `src/lib/agent/trustCore.js:54` (`grantCovers`), `src/lib/inviteStore.js:435` (`inviteIdOf`)
- An invited agent's scene-wide question (`agentconfirmreq`) can be answered yes by the host's tab with no card, for a while. This is the security design the "allow all" flag waits for; `ai-allow-all` is untouched by it and stays off.
- Levels: ask (the default and the fallback), kind (one look kind: sky, light, post, bake, preset), all (`TRUST_ALL_TOOLS`: the look tools plus `create_shader`, `edit_shader`, `shader_code` and `update_objects`' scene row).
- Duration task: ends 2 min after the agent's last question, 15 min after the press, on the host's Stop / Stop all, or when the agent leaves. The agent's own "done" is not read.
- Duration hour: measured on the wall clock and the monotonic clock; a wall clock that goes backwards ends it.
- Duration session: the third duration, with no clock of its own.
- Scope is per agent (the peer id the host's connection gives the message) or per invite (`inviteStore.inviteIdOf(from)`, the host's admission record). A per-invite grant has no task duration, and a dead invite covers nothing.
- A per-agent grant, while it stands, is the answer for that agent. When it ends (time, Stop, Revoke) the agent is pinned at ask until it leaves, the host grants it again, or the host grants its invite from that agent's own row.
- Never covered: `undo_last` (undo, plans, mass delete), the relay question, the Chat question, a reference image's picture, and any tool outside the table.
- The policy is `src/lib/agent/trustCore.js`, pure: `createTrust(facts)`, `grantEnded`, `grantCovers`. It fails closed on a missing record, a missing invite id, an unknown tool, level or duration, and a non-finite time.
- Suite: `tests/unit/trustDuration.test.js` (policy: expiry, clocks, revoke, per-agent vs per-invite, pins, fail closed).

## The trust gate and the wire
Files: `src/lib/agent/confirmGate.js:523` (`handleConfirmRelay`), `src/lib/agent/confirmGate.js:613` (`trust.allows`), `src/lib/wireValidate.js:448` (`agentconfirmreq`), `src/lib/wireValidate.js:455` (`agentconfirmans`), `src/lib/agent/trustCore.js:113` (`sweep`)
- The gate is in `confirmGate.js` `handleConfirmRelay`: `trust.allows(from, data.tool)` runs after the relay / Chat / reference branches, in the host's tab only (`sessionHost === null`) and only for an agent peer (the old text says `isAgentPeer(from)`; the trust line checks `admittedAgent(from)`).
- The request carries no trust field, and `wireValidate` (strict rows `agentconfirmreq` / `agentconfirmans`) drops one that does.
- The answer's `grant` is words for the agent's reply only (`allowedFor` "this task" / "1 hour" / "this session").
- The book of grants is page memory: a reload of the host's tab means ask for everyone.
- Expiry runs in `sweep()` on every read and on a 5 s timer.
- Known limit, unchanged model: the gate applies in the asker's tab after the host's yes. The host decides answers; it does not filter an edit-role peer's scene ops.
- Suites: `tests/unit/trustDurationGate.test.js` (gate + wire rows); `tests/e2e/trust-duration-114.test.cjs` (a real `tools/agent` bridge from an invite link; the clocks are covered by the unit rows, the e2e waits for none).

## What the host sees for agent trust
Files: `src/components/menu/chat/ChatActivity.svelte:181` (Trust log), `src/lib/agentChat.js:226` (`haltAgent`), `src/lib/agent/confirmGate.js:759` (`trustStopped`), `src/components/menu/settings/AssistantViewSettings.svelte:53` (Revoke all ends trust)
- The card for an agent's look question has This task / 1 hour beside This session. The wide level and the invite scope are never on a card.
- AI window > Activity (`ChatActivity.svelte`), host only: each agent's row says what stands with the time left, and has `Allow...` (what / how long / this agent or every agent on its invite) and Revoke.
- Revoke acts at once and also drops the card's This session answers.
- The Trust log is capped at 50 entries and lives on this page only.
- Stop ends task grants (`agentChat.haltAgent` calls `trustStopped`). Settings > Privacy Revoke all ends all of it.
- The block is `data-tree-skip`: consent is in the Never tier, so no agent reads or presses it.

## Every person question and gate carries its call's identity
Files: `src/lib/ai/personAsk.js:151` (`askPerson`), `src/lib/ai/personAsk.js:211` (`askKnown`), `src/lib/agent/confirmGate.js:257` (`gateScenewide`), `src/lib/agent/confirmCore.js:118` (`callerOf`), `tests/unit/askOwnerStatic.test.js:25` (`ALLOWLIST`)
- Every `askPerson(tool, args, { owner, ... })`, `askKnown(tool, confirmId, owner)`, `gateScenewide(tool, args, change, caller)` and `gateQuality(...)` (once named `gateDevice`) call passes the call's own `ctx.owner` / `callerOf(opts)`, never nothing.
- Why: an absent owner falls back to whichever connector call is running on the page (or the tab's own assistant), so the asking app can never read its own answer, or another app's call lends it identity. A scene restore and shader_code were caught this way.
- `tests/unit/askOwnerStatic.test.js` parses every such call in src/lib and fails on one with no owner / caller.
- Two exceptions pass the static check: a call through a wrapper that adds the caller (lookTools' `gateFor(opts)`, found by the nearest binding), or an ALLOWLIST entry that says why the call is the person's own assistant by construction.
- ALLOWLIST entries are keyed by call text, and a stale entry fails the test too.

## A consent kind added later is never covered by an older combined grant
Files: `src/lib/ai/showGrants.js:43` (`GRANTS_KEY`), `src/lib/ai/showGrants.js:29` (`GRANT_KINDS`)
- `show:grants` stores the kinds an answer named (`{app: kind[]}`), not a blanket yes.
- A kind added after a combined grant is asked on its own: `undo` is asked once even after an older build's "Allow everything". The `history107b` row pins this with the bytes that older build writes.
