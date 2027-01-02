# The scene file

A scene is saved as a `.tpscene` file: a zip that holds `session.json` and, beside it, the files the
scene uses (imported models, textures, sounds). This page lists what `session.json` holds at its top
level. The table is generated from the app's own field table (`src/lib/format/sceneFields.js`), the
same table the app writes a scene through, so it cannot fall behind the app.

## How to read the table

- **written**: `always` means every save has the key. `always (null when unset)` means the key is
  always there and is `null` when the scene has nothing of that kind. `when set` means the key is
  left out when the scene has nothing of that kind, so a plain scene's file stays small. A reader
  treats a missing key and `null` the same way: the default.
- **since**: the `formatMinor` the key came in with. Empty means it is older than that number.
- **in a crash-recovery snapshot**: the app keeps one snapshot of the open scene on the device and
  offers it after a reload or a crash. Its side fields are these same fields. The column says where
  the snapshot differs.

## Versions

`format` is 1 and stays 1. A change of shape is a small upgrade step that runs when a scene is
opened (`src/lib/format/upgrades.js`), so the app reads every file it ever wrote and always writes
the newest shape. `formatMinor` says which steps a file already has. A file from a newer app that an
older app opens keeps the keys the older app does not know.

## Fields

<!-- BEGIN scene-fields (generated: npm run docs:scene-fields) -->
| key | written | since | what | in a crash-recovery snapshot |
|---|---|---|---|---|
| `id` | always |  | A random id for this save. A file that is imported gets a new one. | no: a snapshot is one slot, it needs no id |
| `name` | always |  | The scene name shown in lists. | no: the open scene keeps its name on the device |
| `createdAt` | always |  | When it was saved, in milliseconds since 1970. | own form: a snapshot stamps `ts` |
| `format` | always |  | The format number. It is 1 and stays 1; an app asks before opening a higher one. | the same |
| `formatMinor` | always | minor 1 | The additive revision inside the format. Absent means 0. The upgrade steps read it when a scene is opened. | the same |
| `appVersion` | always |  | The app version that wrote the file. For display only. | the same |
| `gameId` | when set |  | The published game this scene is, when it is one. | no: the open scene keeps its game identity on the device |
| `parentGameId` | when set |  | The game this scene was remixed from. | no: as gameId |
| `template` | when set |  | The template this scene started from. | no: as gameId |
| `count` | always |  | How many top-level objects the scene has, for lists. | own form: a snapshot keeps the count in `objects` |
| `thumbnail` | always (null when unset) |  | A small picture of the scene as a data URL, or null. | no: nobody sees a snapshot in a list |
| `objects` | always |  | The top-level objects, each as three.js object JSON. A pristine kit piece is a short stub its pack fills in. | own form: a snapshot holds the objects as one glTF in `scene`, with `multiMaterial`, `groups` and `lights` beside it for what glTF cannot carry |
| `animated` | always |  | Imported models that carry their own animation, kept as their original bytes or as a reference to a file in the scene. | the same |
| `animations` | always |  | The movements made in the Animation window, by object id: clips of keyed tracks. | the same |
| `graphs` | always |  | Every node graph, by owner: `scene` for the scene graph, an object id for an object graph. Each is `{nodes, edges}`. | the same |
| `nodeDefs` | when set | minor 3 | The custom node definitions of a scene saved before 2.0. Read only: when the scene is opened each custom node becomes a code node (step U09) and the key is not written again. | the same |
| `seed` | when set | minor 7 | The number that random() in scene code rolls from, so every device and a reloaded save roll the same. Saved only when a node holds code. | the same |
| `nodeLibrary` | when set | minor 7 | The library node modules the graphs use, by name and version: each holds its code and the hash its nodes pin. Saved only when a node uses one. | the same |
| `nodes` | no (older files only) |  | The scene graph nodes in a file from before `graphs`. Not written since 2.0; read only when `graphs` is absent. | the same |
| `edges` | no (older files only) |  | The scene graph edges in a file from before `graphs`, as `nodes`. | the same |
| `shaderGraphs` | always |  | The shader graphs, by object id. | the same |
| `annotations` | always |  | Drawings and notes placed in the scene. | the same |
| `joints` | always |  | Physics joints between two objects: welds, hinges, ropes. | the same |
| `post` | always (null when unset) |  | The look of the picture (post effects), or null for none. | the same |
| `environment` | when set |  | Sky, fog, exposure and the extra lights, when they are not the default. | the same |
| `physics` | when set |  | Gravity, the Play settings (walker, eye height, start view) and whether the simulation starts on load. | the same |
| `music` | when set |  | The shared music track. | no: it would start sound on a reload |
| `soundEdits` | when set |  | Trims of the sounds in the scene. | the same |
| `bake` | when set |  | The baked light record. | the same |
| `embed` | when set |  | What a page that embeds the scene may read and call. | the same |
| `transport` | when set |  | The music clock settings: tempo, swing, loop length. | the same |
| `patch` | when set |  | The audio cables between objects. | the same |
| `modules` | when set |  | The modules the scene needs, each `{id, version}`. | no: a snapshot is restored on the device that wrote it, where the modules already are |
| `hud` | always (null when unset) |  | The on-screen interface documents, or null for none. | the same |
| `game` | always (null when unset) |  | The game shell (score, lives, rounds), or null for none. | the same |
| `sequences` | when set | minor 2 | The Timeline sequences. | the same |
| `scenePanels` | when set | minor 8 | The scene panels: tool windows made for this scene, each a layout, its values and a script. | the same |
| `chats` | when set |  | The AI conversations kept with the scene. Left out of a download or a published copy unless the author includes them. | the same |
| `chatRefs` | when set |  | The pictures kept from those conversations. | the same |
| `camera` | always (null when unset) |  | The opening view `{position, target}`: the start view set by the author, else where the camera was at the save. | own form: a snapshot keeps where the camera was, under the same key |
| `workspace` | always (null when unset) |  | Where the author left off: the selection and an open edit session. Null for none. | the same |
| `flowViews` | when set |  | Where each graph was left in the node editor (pan and zoom). | the same |
| `chat` | when set |  | The session chat, in a scene stored on the device only. Never in a file. | no: written when a session is stored, not by the builder |
| `library` | when set |  | The Explorer library, in a save that asks for it. | no: written by the save that includes the library, not by the builder |
| `sharedGeometries` | when set | minor 4 | Meshes that repeat in the file, saved once. They are put back where they were used when the file is opened. | no: written by the file writer; a payload in memory never has it |
| `sharedPictures` | when set | minor 9 | Pictures that repeat in the file, saved once. They are put back where they were used when the file is opened. | no: written by the file writer and the stored sessions; a payload in memory never has it |
<!-- END scene-fields -->

## Inside the fields

- An entry of `objects` is three.js object JSON (`object.toJSON()`): `geometries`, `materials`,
  `textures`, `images` and the `object` tree. What the app adds to an object lives in its `userData`.
- A node in `graphs` is `{id, type, position, data}`, with `v` when its type's definition is past
  version 1 and `class` when it has one. An edge is `{id, source, target}` with optional handles.
- Ids are the three.js `uuid` of an object. Fields keyed "by object id" drop the entries of objects
  that no longer exist when the scene is saved.
