---
name: verify-routines
description: Verify a change to routines, the cron-scheduled prompts a host sends to a bean's chat. Use when a change touches creating, listing, or deleting routines, the schedule check, when routines run, or how a routine's turn joins the chat.
---

# Verify routines

Covers `apps/host/src/routines.ts`.

The host checks every routine at the start of each minute and runs the ones whose schedule matches that minute in its local time zone. Check each claim on a host from the `verify-host` skill. A claim about a routine's turn needs a signed-in bean, and the `verify-operations` skill covers the three routine operations.

## Check a claim

- **Runs:** create a routine for the next minute, such as `beans routine create dev "<minute> <hour> * * *" "Reply with only TICK."`. At that minute, `messages` gets a `routine` row with the prompt, then a `bean` row with the reply. A routine that `beans routine delete` removed never runs again.
- **Time zone:** a routine for the same minute in UTC doesn't run, unless the host's zone is UTC.
- **Schedule check:** a schedule that isn't a cron fails with the example schedule in the message, and `routines` gets no row.
- **Turns:** a routine's turn waits for the chat's lock like a `--queue` message. A `chat send` during it steers it.
- **Restarts:** a minute never runs a routine twice. Create a routine for every minute, restart the host partway through a minute, and the new host first runs it at the next minute.

## Traps

- The loop uses `Effect.schedule`, which waits for the next minute before its first check. `Effect.repeat` checks at once, so a host that restarts within a routine's minute runs it again.
- Each run is a real turn, so pick a schedule that runs once and delete the routine when the check is done.
