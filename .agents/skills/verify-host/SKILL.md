---
name: verify-host
description: Run a real Beans host to verify a change, with its own home and port, a signed-in bean, the CLI, raw RPC and MCP probes, and Docker. Use when a check needs a running host, a real turn, or the colima VM.
---

# Verify on a real host

Unit tests can't sign in to a provider, start containers, or run a turn. Prove anything that touches those on a real host on the colima VM, the way `scripts/smoke.sh` does.

Covers `apps/host/src/bin.ts`, `apps/host/src/config.ts`, `apps/host/src/host.ts`, `apps/host/src/db.ts`, and `scripts/smoke.sh`.

## Start a host

1. Pick a home and a port. The host reads `BEANS_HOME` (default `~/.beans`) and `BEANS_PORT` (default 7171). Set both for the host and for every CLI call, and keep `~/.beans` for the person's real beans.
   - A check that needs no turn gets a fresh home under `.scratch/verify/` and a port of its own.
   - A check that needs a turn needs a signed-in bean. Reuse a home from an earlier `scripts/smoke.sh` run, or run `BEANS_HOME=<home> scripts/smoke.sh`, which creates the bean `dev` and asks a person for one sign-in.
2. Check that nothing listens on the port: `lsof -nP -iTCP:<port> -sTCP:LISTEN`. Run one host per port and one host per home. Two hosts on one home fight over its containers.
3. Make the home with `mkdir -p <home>`, then start the host from the worktree under test, in the background: `node apps/host/src/bin.ts up > <home>/host.log 2>&1 &`. Keep its PID. The first start builds the bean image and starts the `beans` colima VM.
4. When you're done, stop it by its PID and check that the port is free.

The host is up when `node apps/host/src/bin.ts bean list` answers.

## Drive it

- **CLI:** `node apps/host/src/bin.ts <command>`. `--help` lists the commands.
- **Raw RPC:** `node .agents/skills/verify-host/rpc.ts <Tag> '<payload json>'` sends one RPC past the CLI's own checks and prints each reply. Leave out the payload for an RPC that takes none. Use it to show that the host checks a payload, not only the CLI.
- **MCP:** `node .agents/skills/verify-host/mcp.ts` lists every tool of `beans mcp` with its input schema. `node .agents/skills/verify-host/mcp.ts '[["ListBeans", {}]]'` calls each tool in order and prints each result.
- **Database:** the host's state is `<home>/beans.db`. Read it with `sqlite3` to show the rows a claim depends on. Write to it only to set up a case, and delete what you wrote.

## Docker

- Docker commands need `DOCKER_CONTEXT=colima-beans`, or `colima-<profile>` for another `BEANS_COLIMA_PROFILE`.
- A chat's container and its volume are both named `beans-chat-<chat id>`. Other homes own other `beans-*` containers and volumes. List them before and after, and leave them as they were.
- Every host stops each `beans.chat` container in the VM that has been idle 30 minutes, whichever home owns it. A test host can stop another home's idle container.

## Compare with the base

To show a test fails before the change, make a throwaway worktree at the base under `.scratch/verify/`, copy in only the diff's test files, and run them there. Remove the worktree when done.

## Traps

- An edited migration doesn't run again on a home that already applied it, so an old home can miss a default or a constraint the code expects. Test a migration on a fresh home.
- To test a rule measured in minutes, lower its constant in a throwaway copy of the worktree, never in the branch.
