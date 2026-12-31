# The hand set

Ten suites, one for each thing a person must be able to do: bring a model in, share it with a second
peer, keep it and get it back. Run it on a branch or a merged head when the full battery cannot run yet
and the change should not wait without any proof. It is about 6.5 minutes of suites on one machine,
7 with the dev server's start. It does not replace a release battery.

The list is `hand` in `tests/e2e/battery.json` (those suites carry `[hand]` in `suites.md`).

| #   | need                    | suite                     | s   | battery                | checks |
| --- | ----------------------- | ------------------------- | --- | ---------------------- | ------ |
| 1   | import a file           | `import-file`             | 41  | optional               | 36     |
| 2   | the Import button       | `import-button`           | 10  | gating                 | 4      |
| 3   | drop into the Explorer  | `explorer-drop`           | 57  | optional               | 11     |
| 4   | object sync, two peers  | `object-sync`             | 37  | gating                 | 12     |
| 5   | late joiner             | `late-joiner-floor`       | 39  | gating (tier 1)        | 7      |
| 6   | autosave restore        | `autosave-restore-latest` | 64  | gating                 | 18     |
| 7   | undo                    | `undo`                    | 47  | optional (also tier 1) | 23     |
| 8   | delete                  | `object-delete`           | 13  | gating (tier 1)        | 7      |
| 9   | enter play              | `play-entry`              | 53  | optional               | 22     |
| 10  | save and open a project | `project-file`            | 21  | excluded               | 56     |

`s` is the suite's wall time on a dev server under load; `checks` is the number of `PASS` rows when
green (29 December 2026). `battery` is how the release battery treats the suite: `gating` a red counts,
`optional` it reports and does not gate, `excluded` it is not in the battery.

## Run it

One dev server, one suite at a time, each with its own log (see `SKILL.md` for `APP_URL`, `PEER_CONFIG`
and how to read a result). `npm run e2e -- <word>` matches by substring (`undo` would also run other
suites), so call each file:

```
for s in $(node -p "require('./tests/e2e/battery.json').hand.join(' ')"); do
  APP_URL=https://localhost:<port>/ node tests/e2e/$s.test.cjs > "<logs>/$s.log" 2>&1
  echo "$s rc=$? pass=$(grep -c '^PASS' "<logs>/$s.log") fail=$(grep -c '^FAIL' "<logs>/$s.log")"
done
```

- `play-entry` has a size section that needs a built app (`scripts/serve-build.cjs`); on a dev server
  that section does not run.
- A change to the agent's build or import tools: add the `agent-*` suites of that area.
