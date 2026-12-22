---
paths:
  - "src/lib/agent/agentInbox.js"
  - "src/lib/agent/agentInboxCore.js"
  - "src/lib/agentChat.js"
  - "src/lib/agentChatCore.js"
  - "src/lib/agentChatRelay.js"
  - "src/lib/busyMarkers.js"
  - "src/lib/busyMarkersCore.js"
  - "tests/unit/agentInbox*.test.js"
  - "tests/unit/agentChat*.test.js"
  - "tests/unit/busyMarkers*.test.js"
---
# Agent tasks (Agents together): rules

Scope: a request handed to an agent, what it may do with it, what people see while it works. Anything here needs a security review. Grants and trust: `ai-consent.md`.

## Who is speaking
- **The sender is the connection.** A `from` or `role` in the payload is never believed, and a status or cancel counts only for the peer that sent it. (`agentChatCore.js`: `applyAgentChat`; `agent/agentInboxCore.js`)
- **A carried field may only lower a role.** `originRole: 'viewer'` is the one word read from a relayed message. (`agent/agentInboxCore.js`: `carry`; `agentChat.js`: `carryOrigin`)
- **A viewer's request holds every edit until the agent picks up a message from someone who may edit.** A final reply does not end the hold, and images are dropped. (`agent/agentInboxCore.js`: `viewerHeld`)
- **The host forwards, it never rewrites identity.** Both ends are agents it admitted, neither muted, only listed fields are copied, rates are capped, and a refusal says one fixed word. A receiver believes `relayed` only from its joined host. (`agentChatRelay.js`: `createChatRelay`, `acceptRelayed`)
- **`replyTo` and `ownerAnswer` survive only when they answer something this page sent to that peer.** Otherwise it arrives as a plain message. (`agent/agentInboxCore.js`: `sentTo`)

## What a task may do
- **From another agent or AI app, a destructive or screen-moving call asks the agent's owner.** Allow once is that call with those arguments, never the rest of the request. (`agent/agentInboxCore.js`: `destructiveCall`, `screenCall`)
- **Only the host's own app task covers one model replace of its `target`.** It is bounded per page, so a stream of tasks cannot swap a scene unasked. A `target` on any other message is dropped. (`agent/agentInboxCore.js`: `replacedObject`, `COVER_MAX`)
- **Stop cancels the running request; a viewer may stop only their own, and cannot halt an agent.** Gated calls answer `cancelled` until the next request. (`agent/agentInboxCore.js`; `agentChat.js`: `haltAgent`)

## What people see
- **Read a task's state from the thread, and only from the agent it went to.** (`agentChatCore.js`: `taskState`, `agentTaskRows`)
- **An agent's words are one cleaned, length-capped line wherever they are drawn or spoken.** (`agentChatCore.js`: `lastLine`; `busyMarkersCore.js`: `cleanLine`)

## Busy markers
- **Only the working agent's own connection sets its markers, and a set replaces that peer's whole set.** The label carries the roster name, and an app in a person's tab says whose tab. (`busyMarkers.js`: `applyRowsNow`; `busyMarkersCore.js`: `applyPeerRows`)
- **A marker is a soft hold that changes no scene data.** Never saved or undone; a person's lock wins, Edit anyway goes ahead, other agents are refused by name. (`busyMarkers.js`: `busyAsk`, `busyRefusal`)
- **Every marker ends.** Caps, idle and total timeouts, the task's final reply, and a peer leaving all close it. (`busyMarkersCore.js`: `sweepMarkers`; `busyMarkers.js`: `endBusyOfTask`, `busyPeerGone`)
- **Pace what is sent and applied.** Progress is at most once a second, and screen reader text is rate limited. (`busyMarkersCore.js`: `PROGRESS_GAP_MS`, `SR_GAP_MS`)
