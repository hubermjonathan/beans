# Beans

Beans runs personal agents, called beans, on Macs you already own, with your own Claude and Codex subscriptions. Each bean lives in its own containers, with its own files, browser, memory, and vault. You talk to every bean from a desktop app and an iPhone and iPad app, over your tailnet.

Beans follows the design of [T3 Code](https://github.com/pingdotgg/t3code): one host per machine owns execution, and thin clients connect to it from anywhere.

**Status:** early development. Nothing runs yet.

## Development

You need Node 26 and pnpm.

```sh
pnpm install
pnpm test
```

## License

MIT. See [LICENSE](LICENSE). Some files are copied from T3 Code, which is also MIT, and [NOTICE](NOTICE) lists them.
