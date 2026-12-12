### Under the hood

- **One table for the properties of an object.** The 57 kinds of object property two tabs exchange (from visibility to terrain layers) are now one table with a shape check each, instead of one long chain. A message with a wrong shape is dropped before it changes anything, and the log line names the property and its fields.
- **One place for what an AI agent's page may do.** The 14 message kinds only an agent's page speaks are one family in the message table, and the rules for an agent's page (it never runs the simulation itself and never writes versions) are kept in one place.
- **One relay for "an agent asks the host".** A mesh made on the host's provider and the simulation run on the host now share one module, one waiting list and one way to say no. What an agent can ask, and the answers it gets, are the same.
