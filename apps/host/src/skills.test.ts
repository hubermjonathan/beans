// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "@effect/vitest";

const root = NodePath.resolve(import.meta.dirname, "../../..");
const read = (path: string) => NodeFs.readFileSync(NodePath.join(root, path), "utf8");
const files = (patterns: Array<string>) =>
  NodeFs.globSync(patterns, { cwd: root }).filter((path) =>
    NodeFs.statSync(NodePath.join(root, path)).isFile(),
  );

const skills = files([".agents/skills/*/SKILL.md"]).map((path) => ({
  folder: NodePath.basename(NodePath.dirname(path)),
  text: read(path),
}));
const named = skills.flatMap(({ text }) =>
  Array.from(text.matchAll(/`[^`]+`/g)).flatMap(([code]) =>
    Array.from(
      code.matchAll(/(?<=[`\s])(?:apps|packages|images|scripts|\.agents)\/[^`\s]*/g),
      ([path]) => path,
    ),
  ),
);
const sources = files([
  "apps/*/src/**",
  "packages/*/src/**",
  "images/**",
  "scripts/**",
  ".agents/skills/*/*.ts",
]).filter((path) => !/(\.test\.ts|\/testing\.ts)$/.test(path));

describe("verification skills", () => {
  it("names each skill after its folder and describes it", () => {
    for (const { folder, text } of skills) {
      expect(text).toMatch(new RegExp(`^---\\nname: ${folder}\\ndescription: \\S`));
    }
    expect(skills.length).toBeGreaterThan(0);
  });

  it("names only paths that exist", () => {
    expect(named.filter((path) => !NodeFs.existsSync(NodePath.join(root, path)))).toEqual([]);
  });

  it("covers every source file with a skill", () => {
    const covered = (path: string) =>
      named.some((name) => path === name || (name.endsWith("/") && path.startsWith(name)));
    expect(sources.filter((path) => !covered(path))).toEqual([]);
  });
});
