- **Some AI tool calls changed shape in 2.0** (beside the renames in the table): the old form is refused, and none is kept as an alias.

| 1.x call | 2.0 call |
|---|---|
| `save_scene {name, folder}` | `scene {action: "save", name, folder}` |
| `where_are_users {pings}` | `status {users: true, pings}` |
| `undo_last {}` / `{count}` / `{preview: true}` | `history {action: "undo"}`, with `count` or `preview: true` |
| `undo_last {redo: true}` | `history {action: "redo"}` |
| `undo_last {history: true}` / `{checkpoints: true}` | `history {action: "list"}` / `{action: "list", checkpoints: true}` |
| `undo_last {checkpoint: "name"}` / `{restore: "name"}` | `history {action: "checkpoint", name}` / `{action: "restore", name}` |
| `undo_last {press: "undo"}` / `{press: "redo"}` | `history {action: "undo", person: true}` / `{action: "redo", person: true}` |
| `undo_last {plan}` | `history {action: "plan", plan}` |
| `create_pivot {objects, at}` | `set_pivot {group: true, objects, at}` |
| `create_shape {action: "shapes", shapes}` | `create_shape {shapes}` (a list, with no action) |
| `set_look` with `unwrap`, `uv`, `uv_islands`, `uv_transform` | the same four actions on `edit_shape` |

- **`scene` saves too.** A connected AI saves the open scene with `scene {action: "save"}`; an agent page of its own lists `scene` with that one action. `status {users: true}` says where each person stands and looks; plain `status` is as short as before. `history` needs an `action` on every call.
