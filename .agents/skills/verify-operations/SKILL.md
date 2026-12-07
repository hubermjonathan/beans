---
name: verify-operations
description: Verify a change to a Beans operation, its contract, or the bean service through the CLI, raw RPC, and MCP. Use when a change adds or changes an RPC, a field, an error, or what creating, updating, or listing beans does.
---

# Verify operations

Covers `packages/contracts/src/index.ts`, `apps/host/src/operations.ts`, and `apps/host/src/beans.ts`.

An operation reaches the host three ways: the CLI command and the MCP tool that `operations.ts` derives from its contract, and the raw RPC under both. Check all three on a host from the `verify-host` skill. None of these checks needs a signed-in bean.

## Check each way in

1. **Unit tests:** `operations.test.ts` checks that every RPC has a CLI command and an MCP tool. `beans.test.ts` runs the service on a temporary database. Add a case there for new service behavior.
2. **CLI:** run the command with `--help`. Each required field is an argument and each optional field is a flag. Then run it with a good value and a bad one. The bad value fails with the schema's message and changes nothing.
3. **Raw RPC:** send the bad value with `rpc.ts`. The host answers with a failure and writes nothing, which shows that the contract holds the check, not only the CLI.
4. **MCP:** list the tool with `mcp.ts` and read its input schema. Then call it with a good value and a bad one.
5. **Errors:** each error reaches the CLI and MCP as its own message, such as "There's no bean named x". With the host stopped, the CLI prints "Can't reach the Beans host. Start it with `beans up`." and the MCP tool fails with the same text.
6. **State:** read the rows in `<home>/beans.db` that the claim depends on.

## Traps

- A bad CLI value prints the command's full help before the error. Read to the end of the output.
- An MCP input schema drops every check and description, such as a name's pattern. Prove that the host rejects a bad value with a call, not by reading the schema.
- `parameter` in `operations.ts` picks each field's CLI form from its schema. A field of a type no operation used before needs its CLI form checked. `--cap` failed this way while number fields were string flags.
