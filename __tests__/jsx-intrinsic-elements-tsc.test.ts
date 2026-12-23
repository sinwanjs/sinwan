import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const TSC = join(ROOT, "node_modules", ".bin", "tsc");
const dir = mkdtempSync(join(tmpdir(), "sinwan-jsx-tsc-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Type-checks `source` as a consumer file of this package's JSX types, with TypeScript checking files in parallel. */
function typecheck(source: string): { exitCode: number | null; output: string } {
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: join(ROOT, "tsconfig.json"),
      compilerOptions: { types: [] },
      include: [join(dir, "*.tsx")],
    }),
  );
  writeFileSync(join(dir, "app.tsx"), source);
  const result = Bun.spawnSync([TSC, "-p", join(dir, "tsconfig.json"), "--checkers", "8"], { cwd: dir });
  return {
    exitCode: result.exitCode,
    output: result.stdout.toString() + result.stderr.toString(),
  };
}

describe("JSX.IntrinsicElements under the TypeScript compiler", () => {
  test("type declarations emit with TypeScript checking files in parallel (no TS2589)", () => {
    const result = Bun.spawnSync(
      [TSC, "-p", join(ROOT, "tsconfig.build.json"), "--outDir", join(dir, "dts"), "--checkers", "8"],
      { cwd: ROOT },
    );
    const output = result.stdout.toString() + result.stderr.toString();
    expect(output).not.toContain("TS2589");
    expect(output).toBe("");
    expect(result.exitCode).toBe(0);
  });

  test("a module augmentation of JSX.IntrinsicElements type-checks without TS2589", () => {
    const { exitCode, output } = typecheck(`
declare module "sinwan/jsx-runtime" {
  namespace JSX {
    interface IntrinsicElements {
      "user-card": { name: string; level?: number };
    }
  }
}

export const ok = (
  <div class="card">
    <user-card name="ada" level={2} />
    <my-widget anything="goes" />
    <svg viewBox="0 0 10 10"><circle cx={5} cy={5} r={4} /></svg>
  </div>
);

// @ts-expect-error: the augmented element requires name
export const missingName = <user-card level={1} />;
// @ts-expect-error: unknown attribute on a native element
export const unknownAttribute = <div notAnAttribute="x" />;
`);
    expect(output).not.toContain("TS2589");
    expect(output).toBe("");
    expect(exitCode).toBe(0);
  });
});
