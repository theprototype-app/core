# wire-gates-1.99.json

The per-type gate table of 1.99.0, made once on the unchanged v1.99.0 tree (lane 20-wire-registry) and never
edited by hand. One row per message type that the dispatch chain, the protocol gate or any per-type table named.

How it was read: the types of the `data.type == '...'` chain in `peerHandler.svelte.js`; the exported tables
imported (`VALIDATORS`, `LOCK_GATED`, `SELF_SPOKEN` with `repliesToSender`, `rateKind`, `POSE_TYPES`, the four role
lists, `PLAY_GUEST_TYPES`, `PROOF_TYPES`); the tables a module kept to itself read from its source text
(`ROOM_SCOPED` with its later `.add` calls, `HELD_WHILE_PRIVATE`, `REPLACING`, `STAT_TYPES`, `AGENT_UNANSWERED`,
`STREAM_TYPES`, `EXEMPT`, `CREATE_TYPES`, `UUID_EDITS`, `FLOW_EDITS`).

203 rows: 197 dispatched, `refuse` (read by the protocol gate), `rjc` / `rjp` / `rjs` (the rejoin proof), and
`map` / `materials` (named by the rate and presence tables, applied by nothing).

`tests/unit/wireRegistry.test.js` compares the registry with it, column by column. Only the `validator` column is
meant to differ: 107 types had a shape test at 1.99, every registered type has one now.
