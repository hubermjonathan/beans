# Beans

Beans runs personal agents, called beans, on Macs you already own, with your own Claude and Codex subscriptions. Each bean lives in its own containers, with its own files, browser, memory, and vault. You talk to every bean from a desktop app and an iPhone and iPad app, over your tailnet.

Beans follows the design of [T3 Code](https://github.com/pingdotgg/t3code): one host per machine owns execution, and thin clients connect to it from anywhere.

**Status:** early development. One bean answers from the CLI.

## Development

You need Node 26, pnpm, and colima.

```sh
pnpm install
pnpm test
```

To talk to a bean, start the host in one terminal and use the CLI in another:

```sh
pnpm beans up                       # starts the `beans` colima VM, builds the bean image, and serves on localhost:7171
pnpm beans bean create dev
pnpm beans sign-in dev              # runs `claude auth login`, or `codex login --device-auth`, in the bean's container
pnpm beans chat send dev "hello"
pnpm beans bean update dev --effort high
```

A bean runs on Claude until you set `--provider codex`. A session can't move between providers, so switching saves the bean's memory and then starts a new session. Each chat signs in to each provider once. Codex reads the same memory files as Claude: the host sends them to Codex as developer instructions on every turn.

Each bean has a `cap`: the share of the account's weekly limit it may use, from 1 to 100 percent. The host records the account's weekly use before and after each turn. A bean is charged the rise during each of its turns. When turns on the same provider overlap, each is charged only its share of its rise, in proportion to its cost among the overlapping turns. A bean at its cap sleeps until the week resets. `pnpm beans usage dev` shows its share and cap.

Every operation is also an MCP tool. To let an agent such as Claude Code use them, add `beans mcp` as a stdio MCP server.

Every call to the host needs a paired device's token. The host writes one for the CLI to `~/.beans/cli-token`. To pair another device, run `pnpm beans device code`, and have the device send that code to `POST /pair` within 10 minutes. The response holds the device's token. `pnpm beans device remove <id>` signs a device out.

`scripts/smoke.sh` runs that whole path against the real VM and asks you for one sign-in.

## License

MIT. See [LICENSE](LICENSE). Some files are copied from T3 Code, which is also MIT, and [NOTICE](NOTICE) lists them.
