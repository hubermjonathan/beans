---
name: verify-pairing
description: Verify a change to device pairing or to the token every RPC needs. Use when a change touches pairing codes, device tokens, the CLI's token file, or which calls need a token.
---

# Verify pairing

Covers `apps/host/src/devices.ts`.

Every RPC needs `authorization: Bearer <token>` from a paired device. The host writes the CLI's own token to `<home>/cli-token`, and `rpc.ts` sends it from there. Check each claim on a host from the `verify-host` skill.

## Check a claim

- **Every operation needs a token.** Send each RPC with `rpc.ts` and a `BEANS_HOME` that points at a folder with no `cli-token`, then at a folder whose `cli-token` holds a made-up token. Each RPC fails with `Unauthorized`, and nothing changes in `beans.db`. The CLI says "This device isn't paired with the host" for a wrong token, and that `cli-token` is missing when there's none.
- **Pairing:** `beans device code` prints a 12-character code. `POST /pair` with `{"code": "<code>", "label": "probe"}` returns a token once, for the code in any letter case. The same code again, a wrong code, and a code older than 10 minutes each get 401. A body without both fields gets 400.
- **Removal:** `beans device remove <id>` signs the device out at once, even on a socket that's already open. Show it with the removed device's token in a folder's `cli-token`.
- **Storage:** `devices.token_hash` holds each token's SHA-256, never the token. `cli-token` has mode 600.
- **Expiry:** `devices.test.ts` moves the test clock 10 minutes ahead, and a code is already rejected at exactly 10 minutes. To show the test catches a change, set `codeLifetime` to 11 minutes in a throwaway copy and watch the test fail.

## Traps

- Never print a token, a `cli-token` file, or a `/pair` response body. Print the token's length or the body's keys. `rpc.ts` masks the CLI's token in what it prints.
- The host keeps pairing codes in memory, so a restart drops every code.
