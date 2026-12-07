---
name: verify-chats
description: Verify a change to how a bean runs a turn, its chat container, or the bean image, with real turns on a signed-in bean. Use when a change touches Claude turns, steering, memory, compaction, sign-in, usage, containers, or the image.
---

# Verify chats

Covers `apps/host/src/chats.ts`, `apps/host/src/claude.ts`, `apps/host/src/containers.ts`, and `images/bean/`.

Unit tests replace containers and Claude with fakes, so every claim here needs a real turn on a signed-in bean, on a host from the `verify-host` skill.

## Run the smoke test

Run `scripts/smoke.sh` after any change in this area. It starts a host, signs in the bean `dev`, and checks that the bean remembers a word across turns and across `/compact`, and that `beans usage` reads both limits. Set `BEANS_HOME` to a signed-in home and `BEANS_PORT` to a free port. Without them it makes a new home, which needs a person to sign in, and it uses port 7171.

## Check a claim

- **Turns:** each `chat send` adds a `user` row and a `bean` row to `messages`, the turn's SDK messages to `turn_events`, and the session to `chats.session_id`. The next turn resumes that session.
- **Steering:** a `chat send` during a running turn joins that turn. Start a long turn, then send a second message a few seconds in. Both sends return the one turn's reply, and `turn_events` has one `result`. With `--queue`, the second message waits and runs its own turn after the first.
- **Memory:** a fact the bean saves shows in `~/memory.md` in the chat's container, or in `~/shared/memory.md` on the bean's volume `beans-bean-<bean id>`, which every chat of the bean mounts. Set `chats.session_id` to NULL and ask for the fact again to show that a fresh session knows it.
- **Compaction:** a chat compacts before a turn when `chats.context_tokens` is over 160,000, and when it has been idle 30 minutes over 100,000. Each compaction runs two `host` turns, the memory save and `/compact`, and `turn_events` gets a `compact_boundary` with `pre_tokens` and `post_tokens`. Lower the limits in a throwaway copy.
- **Time limit:** the host stops a turn after 30 minutes by stopping its container. Lower `turnLimit` in a throwaway copy and ask the bean to run `head -c 250G /dev/zero | sha256sum`. The send fails with "The turn stopped after 30 minutes", and the next send starts a new container.
- **Containers:** `chat open` starts the chat's container and prints its name. `docker inspect` shows the `beans.chat` label, the 1536 MB memory limit, and the chat's volume at `/home/node`. Each start creates the container again from the current image, with the chat's volume and the bean's volume at `/home/node/shared`.
- **Idle stop:** the host stops a chat's container after 30 idle minutes. A container is busy while `docker top` shows more than its two idle processes. `docker exec --detach <container> sleep 600` makes it busy without a turn.
- **Image:** the host builds `images/bean` when it starts. `docker run --rm beans/bean claude --version` shows the version a bump installed.
- **Sign-in:** `beans sign-in <bean>` says the bean is signed in when it is. Otherwise it runs `claude auth login` in the container, which needs a person.
- **Usage:** `beans usage <bean>` prints `fiveHour` and `sevenDay`. Each is a window with `utilization` and `resetsAt`, or null when the account reports none.

## Traps

- A real turn costs the account's usage. Set the bean's effort to `low` and ask for short replies.
- A turn's reply, cost, and timing vary from run to run. Assert on what the host records, not on the reply's exact words.
- The bean refuses to run a long `sleep`. For a turn that runs about a minute, ask it to run `node -e 'setTimeout(() => {}, 4000)'` twelve times, one at a time.
