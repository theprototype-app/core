---
paths:
  - "src/lib/community/libraryAi*.js"
  - "src/lib/community/libraryQuestion.js"
  - "src/components/menu/LibraryQuestion.svelte"
  - "tests/unit/libraryAi.test.js"
  - "tests/e2e/connector-library.test.cjs"
---
# Community library for a connected AI: rules

Scope: what an AI app may read of kits published by other people, and who answers for it. Any change needs a security review.

- **The library question is its own card and never a person question.** No level, "Allow everything", stored grant, spoken answer or tool may answer it, so it must not go through `askPerson`, `showGrants` or the trust book, and it has no Always. (`libraryAi.js`: `gate`, `LibraryQuestion.svelte`)
- **Only a real press answers.** The card and the module both drop an event that is not trusted and any press before the buttons armed; keep both checks and `data-tree-skip`. (`libraryAi.js`: `present`)
- **Only a caller in the person's tab may ask.** The in-app assistant or an app connected in that tab; an agent page and options that say neither are refused without a question. (`libraryAi.js`: `callerOf`)
- **An answer holds only capped plain fields.** Search rows come from `searchRow`, reads from `listingText` and `pageOf`; never spread a provider row into an answer, and never add a kit's code, manifest or picture address. (`libraryAiCore.js`)
- **Every answer with kit text goes through `marked`.** It counts the bytes against the caller's budget and adds the "content by other people" note. (`libraryAi.js`: `marked`)
- **A proposal carries ids and the app's name only.** No other field of the call reaches the install path, and a kit the person said Not now to is not proposed again in the session. (`libraryAi.js`: `propose`)
- **The AI path never fetches a bundle.** Bytes are the install path's, after the person's Add.
