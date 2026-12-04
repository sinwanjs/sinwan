/**
 * Agent docs (`agents/`): the map between source files, docs and
 * declarations, and the check that keeps them in sync with the source.
 */

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  AGENTS,
  COVERED,
  GROUPED,
  ROOT,
  coveredDocs,
  coveredEntries,
  docPathFor,
  exportedNames,
  isGrouped,
} from "../scripts/agents-map.ts";

describe("agents map", () => {
  test("maps a source file to its doc", () => {
    expect(docPathFor("reactivity/signal.ts")).toBe("reactivity/llms.signal.txt");
    expect(docPathFor("control-flow/identity.ts")).toBe("control-flow/llms.identity.txt");
    expect(docPathFor("types.ts")).toBe("llms.types.txt");
  });

  test("maps every file of a grouped folder to the folder's doc", () => {
    expect(GROUPED).toContain("control-flow/components/*");
    expect(isGrouped("control-flow/components/show/client.tsx")).toBe(true);
    expect(isGrouped("control-flow/components/show/nested/deep.ts")).toBe(false);
    expect(isGrouped("control-flow/identity.ts")).toBe(false);
    expect(isGrouped("types.ts")).toBe(false);
    expect(docPathFor("control-flow/components/show/client.tsx")).toBe(
      "control-flow/components/show/llms.show.txt",
    );
    expect(docPathFor("control-flow/shared/hostOf.ts")).toBe("control-flow/shared/llms.shared.txt");
    const entries = coveredEntries();
    const show = entries.filter((entry) => entry.doc === "control-flow/components/show/llms.show.txt");
    expect(show.map((entry) => entry.source)).toContain("src/control-flow/components/show/ssr.ts");
    expect(show.length).toBeGreaterThan(1);
  });

  test("lists every covered source file with its doc and declaration", () => {
    const entries = coveredEntries();
    expect(COVERED).toEqual(expect.arrayContaining(["reactivity", "component", "dev"]));
    expect(entries).toContainEqual({
      source: "src/reactivity/signal.ts",
      doc: "reactivity/llms.signal.txt",
      types: "reactivity/signal.d.ts",
    });
    expect(entries).toContainEqual({
      source: "src/component/create.ts",
      doc: "component/llms.create.txt",
      types: "component/create.d.ts",
    });
    expect([...new Set(entries.map((entry) => entry.doc))].sort()).toEqual(coveredDocs().sort());
    expect(AGENTS).toBe(join(ROOT, "agents"));
  });

  test("covers a top-level file (types.ts) and the grouped hmr folder", () => {
    const entries = coveredEntries();
    expect(COVERED).toEqual(expect.arrayContaining(["types.ts", "common", "hmr"]));
    expect(entries).toContainEqual({ source: "src/types.ts", doc: "llms.types.txt", types: "types.d.ts" });
    expect(entries).toContainEqual({
      source: "src/hmr/component-registry.prod-stub.ts",
      doc: "hmr/llms.hmr.txt",
      types: "hmr/component-registry.prod-stub.d.ts",
    });
    expect(coveredDocs()).toContain("llms.types.txt");
  });

  test("reads exported names from declarations and export lists", () => {
    const source = [
      "export function signal() {}",
      "export async function load() {}",
      "export const a = 1;",
      "export class ReactiveEffect {}",
      "export abstract class Base {}",
      "export interface Signal<T> {}",
      "export type CleanupFn = () => void;",
      "export enum Mode { A }",
      "export declare function declared(): void;",
      "export default function main() {}",
      'export { on } from "./on.ts";',
      'export type { Observer, Subscription as Sub } from "./observable.ts";',
      "export { local as renamed, type Kind, other as default };",
      'export * from "./everything.ts";',
      "const notExported = 1;",
    ].join("\n");
    expect(exportedNames(source).sort()).toEqual(
      [
        "Base",
        "CleanupFn",
        "Kind",
        "Mode",
        "ReactiveEffect",
        "Signal",
        "Sub",
        "a",
        "declared",
        "load",
        "main",
        "on",
        "renamed",
        "signal",
        "Observer",
      ].sort(),
    );
  });

  test("the agent docs match the source (check:agents)", () => {
    const result = Bun.spawnSync(["bun", "run", join(ROOT, "scripts/check-agents.ts")], { cwd: ROOT });
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
