### Under the hood

- **One table for every session message.** Each kind of message two tabs exchange in a shared session (201 kinds) now has one row that says which checks it goes through: which scene it belongs to, who may send it, how it is rate limited, which object lock it respects. Before, this was spread over 12 separate lists and one 800-line chain. Sessions behave the same; the gates of every message kind were compared with 1.99 one by one.
- **Every session message has a shape check.** All the message kinds this version applies are now checked for their shape before they reach the scene; 90 of them were applied as they came. A malformed message is dropped and counted, as before. A message kind from a newer version of the app is still passed on.
