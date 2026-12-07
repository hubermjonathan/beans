# Beans

`README.md` says what Beans is. This file holds the rules for changing it.

## Rules

- **Define each operation once.** An operation is an RPC in `packages/contracts` with an `Operation` annotation, which gives its CLI command and description. `apps/host/src/operations.ts` derives the CLI command and the MCP tool from it, so no operation needs CLI or MCP code. Its behavior is a service method, not code inside a handler.
- **Only the host writes state.** The CLI and the apps call the host over RPC. Nothing else opens the host's SQLite database.
- **Copy from T3 Code, and record it.** `pingdotgg/t3code` is MIT, and Beans follows its design. Add each copied file to `NOTICE` with its source path and commit, and say there when you change it after copying.
- **Import Node modules as namespaces,** as in `import * as NodePath from "node:path"`. Read settings through Effect's `Config`, not `process.env`.
- **Test containers and providers on the real thing.** A change to containers, providers, or sign-in also runs against a real colima VM and the real `claude` and `codex` binaries, not only against fakes.

## Checks

CI runs `pnpm fmt:check`, `pnpm lint`, `pnpm typecheck`, and `pnpm test`. Run them before you push. `pnpm fmt` fixes formatting.

CI can't sign in to a provider, so it never runs a bean. The `verify-*` skills in `.agents/skills` cover the rest, one skill per area of Beans, each with its checks on a real host, its probes, and its traps.

- **Before you push,** invoke the skill of each area the change touches, and prove each claim with it.
- **Keep the skills true in the same pull request.** Add a check for new behavior, change the check for changed behavior, and add each trap you hit while verifying. A new area gets a new skill.
- `apps/host/src/skills.test.ts` fails when a source file belongs to no skill, a skill names a path that doesn't exist, or a skill's `name` differs from its folder.

## Commits and pull requests

Work on a branch and merge through a pull request. A commit subject is `<scope>: <description>`, 50 characters at most, where the scope is the app, package, or area it touches.
