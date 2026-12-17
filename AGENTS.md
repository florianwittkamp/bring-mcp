# Bring MCP agent guide

This is the single source of project instructions for coding agents. Keep it
current when changing the workflow or architecture. Use README.md for user setup
and the public tool catalog.

## Start here

- Run `git status -sb` and preserve unrelated local changes.
- Use Node.js 24 or newer and npm. CI tests Node 24 and 26. For a fresh checkout
  or a changed lockfile, run `npm ci`. Avoid `npm run clean` and `npm run rebuild`
  during routine setup because they delete package-lock.json.
- Run a focused suite with `npm run test:unit -- tests/items.spec.ts`.
  Unit and protocol tests use mocks or simulated HTTP and need no live account.
- **Before committing and before reporting completion, run both
  `npm run test` and `npm run build`. Both must pass.** The test command runs
  Prettier, ESLint with automatic fixes, then Jest. Review the diff afterward
  and run `git diff --check`. Use `npm run test:ci` for non-fixing lint checks
  and Jest coverage.

## Where to make changes

| Task                                                   | Start with                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| Credentials, STDIO startup, version                    | `src/index.ts`, `src/packageInfo.ts`                                  |
| Server instructions and tool groups                    | `src/server.ts`, `src/tools/*.ts`                                     |
| Registration, structured results, per-list write queue | `src/registerTool.ts`                                                 |
| Shared Zod inputs, outputs, MCP annotations            | `src/schemaShared.ts`, `src/toolSchemas.ts`, `src/toolAnnotations.ts` |
| Login, token refresh, retries, Bring operations        | `src/bringClient.ts`                                                  |
| HTTP status, response validation, request timeouts     | `src/bringRequest.ts`                                                 |
| Partial results and cancellation                       | `src/batch.ts`, `src/cancellation.ts`                                 |

Keep stdout exclusively for MCP traffic. Use stderr for diagnostics and avoid
logging credentials, tokens, private list contents or raw API responses.

## Adding or changing a tool

1. Place the implementation in the matching module under `src/tools/`. Register
   new groups in `createBringServer`. Use `registerTool`, shared schemas and
   explicit read-only or mutation annotations. Keep structured results consistent
   with the output schema. Use `formatText` for custom text.
2. Keep TypeScript strict. Reuse `BringService` for dependency injection. When
   extending it, update the mocks in `tests/helpers.ts` and the fake service in
   `tests/protocol.spec.ts`. Explain non-obvious SDK workarounds in comments.
3. Add meaningful Jest coverage for each feature and regression tests for fixes.
   If a change is too trivial to test, explain why in a code comment. Exercise
   error paths as well as successful calls.
4. The server currently exposes **19 tools**. When adding, removing or renaming
   tools, update the ordered `expectedToolNames` and test description in
   `tests/integration.spec.ts`, the discovery count in `tests/protocol.spec.ts`,
   the README and this count. Check both legacy and modern MCP modes, including
   how root-array results are represented.

## Bring behavior to preserve

- Prefer `BRING_EMAIL` and `BRING_PASSWORD`. `MAIL` and `PW` are legacy aliases.
  Login happens on demand and concurrent callers share it. The client relies
  on SDK internals for the token, UUID and headers. Test dependency upgrades
  against the real package with mocked HTTP in `tests/bringPackage.spec.ts`.
- Verify list identity. When the default is stale or settings cannot be read,
  never silently switch to another list. Only use the sole-list fallback when
  valid settings contain no default.
- List mutations use exact article names. Image tools take the `uuid` from
  `getItemsDetails` as `itemId`. Preserve form encoding for special characters.
  An update replaces the full specification. Recent items have no purchase dates.
- Preserve the 15-second attempt limit, single retry budget, shared refresh on
  401 and Retry-After handling. Check HTTP status and application-level errors.
  When a write times out, check the list before repeating it.
- Serialize changes to the same list within a client. Stop batches on failure
  and report completed, failed and unprocessed items. Respect cancellation
  before queued writes and between batch items. Already sent changes may persist.

## Live data and releases

- Keep credentials, local tunnel configuration and logs out of Git and npm.
  Use simulated responses by default. Only change live lists when authorized.
  For live tests, check for name collisions, verify changes by reading back and
  respect user-requested pauses before cleanup.
- `npm run build` type-checks source and tests, then emits JavaScript and
  declarations under `build/src/` via `tsconfig.build.json`. Run the local build
  with `node build/src/index.js`. `npx bring-mcp@latest` runs the published version.
- For an authorized release, check the version in package.json and
  package-lock.json, inspect `npm pack --dry-run` and verify CI on the intended
  commit. Creating a GitHub release triggers `.github/workflows/publish-npm.yml`.
  Verify the workflow, npm version, distribution tag and commit before reporting
  publication. Registry visibility can lag behind a successful upload.
