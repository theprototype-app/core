### Changed

- Under the hood: the properties of an object that travel between people (57 kinds, from visibility to terrain layers) are now one table with a shape check each, instead of one long chain. A message with a wrong shape is refused before it changes anything, and the log line names the property and its fields.
- Under the hood: the messages only an AI agent's page speaks are one family in the wire registry, and the rules for what an agent's page may do (it never runs the simulation or writes versions itself) are kept in one place.
- Under the hood: the two "an agent asks the host" relays (a mesh on the host's provider, the simulation) are one module with one waiting list and one way to say no. Nothing changes in what an agent can ask or in the answers it gets.
