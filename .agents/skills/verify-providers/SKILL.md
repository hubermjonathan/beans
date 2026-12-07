---
name: verify-providers
description: Verify a change to how a bean runs a turn on Claude or Codex, signs in, or reads its usage. Use when a change touches either provider's turn, sign-in, or usage reading, the Codex app-server client, or switching a bean's provider.
---

# Verify providers

Covers `apps/host/src/claude.ts`, `apps/host/src/codex.ts`, and `packages/effect-codex-app-server/`.

A provider runs each turn in the chat's container. Claude runs through the Agent SDK, which starts `claude` with `docker exec`. Codex runs through `codex app-server`, which speaks JSON-RPC over stdio. Each needs its own sign-in, so check a claim on a host from the `verify-host` skill with a bean signed in to the provider under test. A change to one provider's turn also runs the same checks on the other provider, to show that nothing shared broke.

## Sign in

`beans sign-in <bean>` says the bean is signed in when its provider's status command exits 0: `claude auth status` or `codex login status`. Otherwise it runs `claude auth login` or `codex login --device-auth` in the container, which needs a person. A Codex bean that isn't signed in fails its turn with "<bean> isn't signed in to Codex. Run `beans sign-in <bean>`."

## Check a claim

- **Turns:** run the steps of `scripts/smoke.sh` by hand on a bean of the provider: it remembers a word across turns and across `/compact`, and `beans usage` reads both windows. The smoke test itself uses a Claude bean.
- **Events:** `turn_events` records each Claude SDK message by its `type`, and each Codex notification by its method, such as `turn/completed`.
- **Steering:** on Codex, a second `chat send` during a turn calls `turn/steer`, and `turn_events` gets one `turn/completed` for the turn. Use the long turn from the `verify-chats` skill.
- **Memory:** Codex gets the image's memory file as developer instructions, with each `@~/` line replaced by that file's text, then the bean's instructions. A fact in `~/memory.md` reaches a new thread.
- **Usage:** `beans usage <bean>` prints `fiveHour` and `sevenDay`. Each is a window with `utilization` and `resetsAt`, or null when the account reports none. On Codex, `fiveHour` is the 300-minute window and `sevenDay` the 10,080-minute window. A Codex turn's `cost` counts tokens, because Codex reports no price, so shares on Codex split by tokens.
- **Switching:** `beans bean update <bean> --provider codex` on a chat with a session first runs a `host` turn that saves memory, then clears `chats.session_id` and `chats.context_tokens`. The next turn starts a new thread on the new provider and knows the saved facts.

## Talk to the app server

To see what `codex app-server` sends, write JSON-RPC lines to it in a chat's container and keep stdin open for a few seconds:

```sh
(printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"probe","title":"Probe","version":"0"},"capabilities":{"experimentalApi":true}}}' \
  '{"jsonrpc":"2.0","method":"initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"account/read","params":{}}'; sleep 4) |
  docker exec --interactive <container> codex app-server
```

`account/read` answers `"requiresOpenaiAuth":true` with a null `account` when the container isn't signed in. `account/rateLimits/read` returns the usage windows.

## Traps

- `fs/readFile` fails on a file that doesn't exist, and a chat's memory files start out missing. The host reads a missing file as empty.
- Codex's `usedPercent` is a whole number, and its `resetsAt` is in Unix seconds.
- The app server warns that bubblewrap is missing. Beans runs Codex with `danger-full-access`, so the warning doesn't matter.
