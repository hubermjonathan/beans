---
name: verify-chats
description: Verify a change to how a bean runs a turn, its chat container, or the bean image, with real turns on a signed-in bean. Use when a change touches Claude turns, sign-in, usage, containers, or the image.
---

# Verify chats

Covers `apps/host/src/claude.ts`, `apps/host/src/containers.ts`, and `images/bean/`.

Unit tests replace containers and Claude with fakes, so every claim here needs a real turn on a signed-in bean, on a host from the `verify-host` skill.

## Run the smoke test

Run `scripts/smoke.sh` after any change in this area. It starts a host, signs in the bean `dev`, and checks that the bean remembers a word across turns and across `/compact`, and that `beans usage` reads both limits. Set `BEANS_HOME` to a signed-in home and `BEANS_PORT` to a free port. Without them it makes a new home, which needs a person to sign in, and it uses port 7171.

## Check a claim

- **Turns:** each `chat send` adds a `user` row and a `bean` row to `messages`, the turn's SDK messages to `turn_events`, and the session to `chats.session_id`. The next turn resumes that session.
- **Containers:** `chat open` starts the chat's container and prints its name. `docker inspect` shows the `beans.chat` label, the 1536 MB memory limit, and the chat's volume at `/home/node`. A removed container is created again on the next `chat send`, with the files in its volume.
- **Idle stop:** the host stops a chat's container after 30 idle minutes. A container is busy while `docker top` shows more than its two idle processes. `docker exec --detach <container> sleep 600` makes it busy without a turn.
- **Image:** the host builds `images/bean` when it starts. `docker run --rm beans/bean claude --version` shows the version a bump installed.
- **Sign-in:** `beans sign-in <bean>` says the bean is signed in when it is. Otherwise it runs `claude auth login` in the container, which needs a person.
- **Usage:** `beans usage <bean>` prints `fiveHour` and `sevenDay`. Each is a window with `utilization` and `resetsAt`, or null when the account reports none.

## Traps

- A real turn costs the account's usage. Set the bean's effort to `low` and ask for short replies.
- A turn's reply, cost, and timing vary from run to run. Assert on what the host records, not on the reply's exact words.
