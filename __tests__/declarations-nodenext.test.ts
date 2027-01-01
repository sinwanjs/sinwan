import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const TSC = join(ROOT, "node_modules", ".bin", "tsc");
const project = mkdtempSync(join(tmpdir(), "sinwan-nodenext-"));
const installed = join(project, "node_modules", "sinwan");
const manifest: { exports: Record<string, unknown> } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

function run(cmd: string[], cwd: string): { exitCode: number | null; output: string } {
  const result = Bun.spawnSync(cmd, { cwd });
  return { exitCode: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}

/** Type-checks `source` in a project that has only the published declarations and resolves modules as Node does. */
function typecheck(source: string): { exitCode: number | null; output: string } {
  writeFileSync(join(project, "app.tsx"), source);
  return run([TSC, "-p", project], project);
}

beforeAll(() => {
  const emitted = run([TSC, "-p", join(ROOT, "tsconfig.build.json"), "--outDir", join(installed, "dist")], ROOT);
  if (emitted.exitCode !== 0) throw new Error(emitted.output);
  const shims = run(["bun", "run", join(ROOT, "scripts/make-shims.ts"), join(installed, "dist")], ROOT);
  if (shims.exitCode !== 0) throw new Error(shims.output);
  mkdirSync(join(project, "node_modules", "@types"));
  for (const name of ["csstype", "@types/node"]) symlinkSync(join(ROOT, "node_modules", name), join(project, "node_modules", name));
  copyFileSync(join(ROOT, "package.json"), join(installed, "package.json"));
  writeFileSync(join(project, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(project, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "NodeNext",
        moduleResolution: "NodeNext",
        target: "ESNext",
        lib: ["ESNext", "DOM", "DOM.Iterable"],
        types: ["node"],
        strict: true,
        skipLibCheck: false,
        noEmit: true,
        jsx: "react-jsx",
        jsxImportSource: "sinwan",
      },
      files: ["app.tsx"],
    }),
  );
}, 60_000);

afterAll(() => {
  rmSync(project, { recursive: true, force: true });
});

describe("published declarations with moduleResolution NodeNext", () => {
  test("every entry resolves, with everything it refers to", () => {
    const entries = Object.entries(manifest.exports)
      .filter(([, conditions]) => typeof conditions === "object" && conditions !== null && "types" in conditions)
      .map(([subpath]) => subpath.replace("./", "sinwan/"));
    expect(entries).toContain("sinwan/reactivity");
    const { exitCode, output } = typecheck(entries.map((entry, index) => `export * as entry${index} from "${entry}";`).join("\n"));
    expect(output).toBe("");
    expect(exitCode).toBe(0);
  });

  test("names keep their types, JSX included", () => {
    const { exitCode, output } = typecheck(`
import { signal, type Signal } from "sinwan/reactivity";

export const count: Signal<number> = signal(1);
// @ts-expect-error: a signal of a number does not hold a text
count.value = "one";

export const ok = <div class="card">{count}</div>;
// @ts-expect-error: unknown attribute on a native element
export const unknownAttribute = <div notAnAttribute="x" />;
`);
    expect(output).toBe("");
    expect(exitCode).toBe(0);
  });
});
