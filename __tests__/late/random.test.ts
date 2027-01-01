import { describe, expect, spyOn, test } from "bun:test";
import { DEFAULT_HYDRATION_ADAPTER } from "../../src/hydration/markers.ts";
import { hydrate } from "../../src/hydration/index.ts";
import { prepareShell, renderShell, streamShell } from "../../src/server/index.ts";
import { Browser, inPieces, onServer, settle } from "./browser.ts";
import { lib, randomTree } from "./tree.ts";

const PAGES = Number(process.env.LATE_PAGES ?? 200);
const FROM = Number(process.env.LATE_FROM ?? 0);

/** The HTML as the browser has it, without what only hydration reads. */
const plain = ({ app }: Browser) => DEFAULT_HYDRATION_ADAPTER.stripMarkers(app.innerHTML);
/** Without the comments and attributes that hydration adds or takes away. */
const bare = (browser: Browser) =>
  plain(browser).replace(/<!--.*?-->/g, "").replace(/ selected=""/g, "");
/** Without `useId`: a late part counts from its own position. */
const withoutIds = (html: string) => html.replace(/:t[\w.]+-0:/g, "ID");
/** Remembers the elements of the app; the result tells whether they are still the same ones. */
function keeps(browser: Browser): () => boolean {
  const elements = () => [...browser.app.querySelectorAll("*")];
  const before = elements();
  return () => elements().every((element, at) => element === before[at]);
}
const atOnce = () => Promise.resolve();

async function wholePage(seed: number, failing: boolean): Promise<Browser> {
  const html = await onServer(() =>
    renderShell({ component: randomTree(lib, seed, atOnce, failing) }),
  );
  const browser = new Browser();
  await browser.receive(html);
  return browser;
}

function inParts(seed: number, order: number, { prepared = false, failing = true } = {}) {
  return inPieces((slow) => {
    const options = { component: randomTree(lib, seed, slow, failing), late: true };
    return prepared ? prepareShell(options) : streamShell(options);
  }, order);
}

async function opened(pieces: string[]): Promise<Browser> {
  const browser = new Browser();
  for (const piece of pieces) await browser.receive(piece);
  return browser;
}

describe("late parts of made-up pages", () => {
  test(`end as the page that is sent whole (${PAGES} pages, each in three orders)`, async () => {
    let late = 0;
    for (let seed = FROM; seed < FROM + PAGES; seed++) {
      const say = `page ${seed}`;
      const whole = plain(await wholePage(seed, true));
      const pieces = await inParts(seed, seed);
      const first = plain(await opened(pieces));
      const second = plain(await opened(await inParts(seed, seed + 7)));
      const prepared = await opened(await inParts(seed, seed + 13, { prepared: true }));
      expect(withoutIds(first), say).toBe(withoutIds(whole));
      expect(second, say).toBe(first);
      expect(plain(prepared), say).toBe(first);
      expect(prepared.document.body.innerHTML, say).not.toContain("<!--sinwan-l:");
      if (pieces.length > 1) late += 1;
    }
    expect(late).toBeGreaterThan(PAGES / 10);
  }, 120_000);

  test(`hydrate like the page that is sent whole, whenever the parts arrive (${PAGES} pages)`, async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    let compared = 0;
    try {
      for (let seed = FROM; seed < FROM + PAGES; seed++) {
        const run = async (browser: Browser, rest: string[] = []) => {
          error.mockClear();
          const app = hydrate(randomTree(lib, seed, atOnce, false), browser.app);
          await settle();
          for (const piece of rest) await browser.receive(piece);
          await browser.end();
          await settle();
          return app;
        };
        const whole = await wholePage(seed, false);
        const sent = bare(whole);
        const kept = keeps(whole);
        await run(whole);
        // A few pages do not hydrate cleanly without late parts either.
        if (bare(whole) !== sent || error.mock.calls.length || !kept()) continue;
        compared += 1;

        const pieces = await inParts(seed, seed, { failing: false });
        for (const before of [1, pieces.length, 1 + (seed % pieces.length)]) {
          const say = `page ${seed}, ${before} of ${pieces.length} before hydration`;
          const browser = await opened(pieces.slice(0, before));
          const same = keeps(browser);
          const app = await run(browser, pieces.slice(before));
          expect(withoutIds(bare(browser)), say).toBe(withoutIds(sent));
          expect(error.mock.calls, say).toEqual([]);
          expect(browser.store?.wait.size ?? 0, say).toBe(0);
          if (before === pieces.length) expect(same(), say).toBe(true);
          app.unmount();
        }
      }
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
    expect(compared).toBeGreaterThan(PAGES * 0.95);
  }, 120_000);
});
