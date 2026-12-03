# Contributing conventions

Read [docs/DEVELOPING.md](docs/DEVELOPING.md) first: it describes how each part works.
These rules apply to every change, by people and by agents.

## One change per PR

- A PR does one thing. Unrelated fixes go in separate PRs, so one can merge while the other is discussed.
- Don't touch unrelated code (sidebar favorites, formatting sweeps, and so on) in a feature PR.

## Tests come with the change

- Rust: add a store test for the data.
- UI: add a test in `app/scripts/ui-tests.js` for what the user sees.
- The UI tests run against the mock backend (`app/src/mock.ts`), so new behavior needs a mock version too.
- Don't break existing tests. If one fails, fix your change, not the test, unless the behavior is meant to change.

## Docs come with the change

- `docs/DEVELOPING.md`: update the section for the part you changed.
- `README.md`: update the feature list when a feature is added or changed.

## Public repo: example data only

- Tests, mocks, docs and placeholders use `example.com`, `example.net`, `example.org`, never real domains, addresses or names.
- Never commit secrets, tokens or real mail content.

## Before pushing, run what CI runs

```sh
cargo test --workspace --exclude mail-app
cd app
npm ci
npm run build        # tsc --noEmit && vite build (CI does this in the bundle job)
npm run test:unit
npm run test:ui
```

If you changed sync or server code, CI also runs the server tests against Dovecot and Mailpit
in Docker: `eval "$(test-server/test-server.sh up)"` then `cargo test -p mail-core --test server`.

## Design habits to follow

- Use the existing structure: if a feature belongs to an account, put it on that account's settings, not a new tab.
- Error messages name every likely cause, and say whose permission or setting is missing when that's knowable.
- Tokens: accounts that share a Microsoft address share one token session. Two sessions renewing the same rotating refresh token will have one refused.
- Add and remove operations take turns, so removal can't leave behind something still being added.
- Removing a parent removes its children, and the confirmation dialog names them.

## Commits

- Short, descriptive subject line in the same style as `git log`.
- `docs/trust/` reports are generated for specific commits. Don't edit them by hand.
