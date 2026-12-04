/**
 * The React-compatible types fit Sinwan's JSX (2.6.1): components typed with
 * `FC`/`ComponentType`, `memo`/`lazy` results, context providers and
 * consumers, and `<Fragment>` are valid JSX. `bun run typecheck` checks this
 * file; the tests check the same code runs.
 */

import { describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { Fragment as RuntimeFragment } from "../src/jsx/jsx-runtime.ts";
import { renderToStaticMarkup } from "../src/react/render-to-static-markup.ts";
import {
  createContext,
  Fragment,
  lazy,
  memo,
  Suspense,
  type ComponentType,
  type FC,
  type PropsWithChildren,
  type StateGetter,
  useTransition,
} from "../src/react/index.ts";
import { mount } from "../src/renderer/mount.ts";

const Card: FC<PropsWithChildren<{ title: string }>> = (props) => (
  <section>
    <h2>{props.title}</h2>
    {props.children}
  </section>
);
const Price: ComponentType<{ amount: number }> = (props) => <b>{props.amount} €</b>;
const MemoPrice = memo((props: { amount: number }) => <i>{props.amount}</i>);
const Theme = createContext("light");

describe("React types in JSX", () => {
  it("FC, ComponentType, memo, context and Fragment render", async () => {
    const html = await renderToStaticMarkup(
      <Theme.Provider value="dark">
        <Fragment>
          <Card title="Tea">
            <Price amount={4} />
            <MemoPrice amount={5} />
          </Card>
        </Fragment>
        <RuntimeFragment>
          <Theme value="blue">
            <Theme.Consumer>{(theme) => <em>{theme}</em>}</Theme.Consumer>
          </Theme>
        </RuntimeFragment>
      </Theme.Provider>,
    );
    expect(html.replace(/<!--[^>]*-->/g, "")).toBe(
      "<section><h2>Tea</h2><b>4 €</b><i>5</i></section><em>blue</em>",
    );
  });

  it("lazy components are typed as JSX components", () => {
    const Chart = lazy(async () => ({ default: (props: { title: string }) => <figure>{props.title}</figure> }));
    const window = new Window();
    Object.assign(globalThis, { window, document: window.document });
    const container = document.body.appendChild(document.createElement("div"));
    mount(() => <Suspense fallback={<p>…</p>}><Chart title="Sales" /></Suspense>, container);
    expect(container.textContent).toBe("…");
  });

  it("hooks that return getters are typed as getters", () => {
    const check = (getter: StateGetter<boolean>) => getter;
    // `useTransition` needs a component; only its type is checked here.
    const typed: () => [StateGetter<boolean>, unknown] = () => useTransition();
    expect(typeof check).toBe("function");
    expect(typeof typed).toBe("function");
  });
});
