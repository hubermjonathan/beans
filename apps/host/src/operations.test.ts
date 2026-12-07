import { describe, expect, it } from "@effect/vitest";
import { BeansRpcs } from "@beans/contracts";
import type { Command } from "effect/cli";
import { operationCommands, toolkit } from "./operations.ts";

const paths = (commands: ReadonlyArray<Command.Command.Any>, prefix = ""): Array<string> =>
  commands.flatMap((command) => {
    const path = `${prefix}${command.name}`;
    const children = command.subcommands.flatMap((group) => group.commands);
    return children.length > 0 ? paths(children, `${path} `) : [path];
  });

describe("operations", () => {
  const tags = [...BeansRpcs.requests.keys()];

  it("serves every operation as a CLI command", () => {
    expect(new Set(paths(operationCommands)).size).toBe(tags.length);
  });

  it("serves every operation as an MCP tool", () => {
    expect(Object.keys(toolkit.tools).toSorted()).toEqual(tags.toSorted());
  });
});
