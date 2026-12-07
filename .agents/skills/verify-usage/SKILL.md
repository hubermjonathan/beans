---
name: verify-usage
description: Verify a change to how Beans measures usage or caps a bean's share of the weekly limit. Use when a change touches a turn's usage readings or cost, the share query, the cap, or what `beans usage` shows.
---

# Verify usage

Covers `apps/host/src/beans.ts`, which holds the share query, and `apps/host/src/claude.ts` and `apps/host/src/codex.ts`, which take the readings.

Each turn writes a `turns` row with the provider, its start and end, the account's seven-day use before and after (`used_before` and `used_after`), when the week resets, and the turn's cost. A bean's share is its part of the week's rise in use. Once the share reaches the bean's `cap`, its next turn fails with `BeanAsleep`. Check readings on a host from the `verify-host` skill with a signed-in bean.

## Check a claim

- **Readings:** after a turn, its `turns` row has the `resets_at` that `beans usage` shows, and a `cost` that is the turn's own. On Claude, that's the rise in the session's `total_cost_usd`, not the running total in the `result` event.
- **Background tasks:** a turn that starts a background task gets two `result` events in `turn_events` and one `turns` row, costed from the last result.
- **Failed reading:** a turn whose usage read fails still replies and writes no `turns` row. Make the read fail in a throwaway copy.
- **Share:** `usage.test.ts` checks the share rules on a temporary database. Add a case there for a new rule. The rules:
  - A turn is charged only the rise above the highest `used_after` of any turn this week that ended before it started.
  - Turns that overlap split a rise by cost, or evenly when they all cost $0.
  - The beans' charges for a week never add up to more than the week's rise, the highest `used_after` less the lowest `used_before`. Check this bound with a throwaway script that inserts many random weeks of rows.
- **Week:** only turns of the provider's latest week count, and only while its `resets_at` is still ahead.
- **Cap:** after `beans bean update <bean> --cap 1` on a bean whose share is 1 or more, its next `chat send` fails with "<bean> used its share of the weekly limit and is asleep until <reset>".

## Traps

- Claude's before reading comes from a cache that can be minutes old, and its after reading is a whole percent. One turn's `used_before` rarely equals the previous turn's `used_after`.
- After a turn's input ends, a usage read on a later `result` fails with "Query closed before response received". A turn with a background task has a later result, so it keeps the last reading that worked.
- The seven-day reading counts the whole account. A person's own use of the account during a turn adds to that turn's rise.
