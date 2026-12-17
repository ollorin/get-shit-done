# 63-03 Summary: store is one file

## Result
- Commit `9148ea1d` refactor(63-03): the store is `get-shit-done/bin/state-store.js`. Schema v1 SQL is inlined as `MIGRATIONS[0]`; `MIGRATIONS[1]` (v2) is unchanged in effect. `lib/` is removed (`git rm -r lib`).
- Packaging from 63-02 dropped: the `"lib"` entry in package.json `files`, the installer copy of `lib/store` (bin/install.js), the install-record entry (bin/install-record.js), and the `lib` lines in bin/install.test.js. Those files now match main except for the store test entries in package.json's `test` script.
- `loadStore()` in get-shit-done/bin/gsd-tools.js requires `./state-store.js`.
- tests/store/*.test.js require `get-shit-done/bin/state-store.js`. No test reads schema.sql any more. The installed-layout test copies the get-shit-done tree, symlinks node_modules, and runs `state migrate` and `state render` from the copy.

## Net line change vs main (get-shit-done/bin, incl. state-store.js)
`git diff --numstat main HEAD -- get-shit-done/bin`: +808 / -967, **net -159**.

## Verification
- `npm test`: 3425 pass, 0 fail.
- tests/store/*: 38 pass across the three files.

## Not verified
- A real `node bin/install.js` run into a temp config dir was denied by the auto-mode classifier. It was not retried by another route. The installed layout was covered only by the copy-based test above.

## Self-Check: INCOMPLETE
The real installer run and its check of the installed tree are outstanding. Everything else in the task passed.
