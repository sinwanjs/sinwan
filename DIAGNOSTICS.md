# Sinwan diagnostics

Sinwan reports code that compiles but misbehaves, in development only:

- **`SW1xx`: compiler diagnostics.** `sinwan-compiler` (1.4+) reports them while compiling JSX, with `file:line:column`. `bun-plugin-sinwan` prints them in the dev server terminal; `vite-plugin-sinwan` reports them as Vite warnings. Silence one with `/* sinwan-ignore SW101 */` on the reported line or the line above (`sinwan-ignore` alone silences every code there).
- **`SW2xx`: runtime warnings.** Sinwan's development bundle prints them in the browser console, once per message, as `[Sinwan] SW2xx: …`. The production bundle contains none of them.

Libraries built on Sinwan can report their own runtime warnings with `devWarn` from `sinwan/dev`.

## Compiler

### SW101 — zero-argument function on a component prop

```tsx
<Gate content={() => <Overview />} />     // reported
<Gate content={(_owner) => <Overview />} /> // a callback: give it a parameter
<Gate title={user.value.name} />          // a value: pass it directly
```

Sinwan reads a zero-argument function on a component prop as a getter, so the component receives its **return value**. A callback never arrives as a function; `action={async () => save()}` even runs `save()` whenever the prop is read. Callback names (`onSelect`, `onclick`, …), `children`, `ref`, intrinsic elements and built-in control flow are not reported. You never need a manual getter: the compiler already tracks reactive reads.

### SW102 — a new object in `when`

```tsx
<Show when={user.value ? { ...user.value } : null}>…</Show> // reported
<Show when={!!user.value}>…{user.value!.name}…</Show>       // a boolean
```

`Show`, `Match` and `Key` compare `when` by identity. An expression that builds an object or array (a literal, `new`, or one in a `?:` / `&&` branch) produces a new identity on every evaluation, so the content is torn down and rebuilt whenever anything the expression reads changes. Focus, scroll and local state inside are lost. Pass a boolean and read the value in the children, or keep the object stable with `computed`.

### SW103 — `value={undefined}` on a component

The prop is present, so a controlled component (sinwan-ui `Select`, `Switch`, `Dialog`, …) is controlled with no value and ignores input. Omit the prop for an uncontrolled component, or pass `null` / `""` for an empty controlled one.

### SW104 — an `Index` item used as a value

```tsx
<Index each={rows}>{(item) => <p>{item.name}</p>}</Index>   // reported: Function.name
<Index each={rows}>{(item) => <p>{item().name}</p>}</Index> // call the getter
<For each={rows}>{(item) => <p>{item.name}</p>}</For>       // or use For for values
```

`Index` passes each item as a getter, so it can update a row in place. Reading a property, using it in an operator or template, testing its truthiness, or destructuring the parameter all act on the function. TypeScript accepts `item.name` because functions have a `name`.

### SW105 — list children that are not a render function

`For`, `Index` and `Virtual` call their children once per item, so they must be a function: `{(item) => <Row item={item} />}`. A JSX element, text or string child is reported.

### SW106 — an inline zero-argument `Dynamic` component

```tsx
<Dynamic component={() => <Row />} />  // reported: renders nothing
<Dynamic component={Row} />            // Row = cc(...)
```

`Dynamic` reads `component` like any reactive value, so a zero-argument function is called as a getter. It then receives an element instead of a component and renders nothing. SW207 catches the same mistake at runtime when the function comes from elsewhere.

### SW110 — a derived local snapshots a reactive read

`const label = user.value.name` in a component body reads once. When used in JSX it never updates. With sinwan-compiler 2.0.0 derived locals are on by default and such a `const` becomes a getter, so SW110 is reported only with `derivedLocals: false`, or, with it on, when the initializer reads reactive state but is not a read the compiler can re-run (`const id = nextId(props.id)`). Use a getter or `computed`, inline the read in JSX, mark a pure helper `/** @sinwan-pure */`, or mark an intentional snapshot with `/* sinwan-snapshot */`.

### SW111 — a derived local in a setup `if`

An `if` in a component body runs once, at setup. With `derivedLocals` the compiler calls the getter there to keep boolean meaning, but the branch never re-runs. Use `Show` for reactive branches.

### SW112 — template hoisting skipped

Template extraction failed for an unexpected reason (a construct the compiler should support): the element still renders, through the slower non-template path; report it. The skips made on purpose (spread attributes `<div {...props}>`, a member-expression component nested inside an inner element) are not reported (since sinwan-compiler 1.5.1).

### SW113 — `${…}` in a quoted `style` string

`style="color:${c}"` is a plain string and is not interpolated. Use `` style={`color:${c}`} ``.

## Runtime

### SW201 — `when` rebuilt content for nothing

`Show` or the selected `Match` re-rendered because `when` changed from one truthy value to another and the rebuild was avoidable: a number or string that changed while the children do not receive the value (`when={items.value.length}`: use `when={items.value.length > 0}`), or an object that the children do not receive or that is an equal copy (for example after a refetch). `Key` warns for the equal-copy case: remounting on a new key is its purpose. The message names the owning component. Same fixes as SW102.

### SW202 — controlled prop is `undefined` (sinwan-ui-core)

A sinwan-ui-core control got `value`, `checked` or `open` with an `undefined` value. It is controlled with no value, so it ignores input. Omit the prop, or pass `null` / `""`.

### SW203 — `For` rows remounted with unchanged keys

`For` with `by` keeps a row only when both its key and its item object are unchanged. A refetch that returns equal data as new objects remounts every row, which loses focus, scroll and local state. Keep item objects stable (update them in place, or reuse the old object when the data is the same), or use `Index` to render rows by position. Warns once per `For`, with the number of rows.

### SW204 — `Portal` selector matched nothing

`<Portal mount="#dock">` looks the selector up when it mounts. If no element matches, the content is rendered nowhere. Create the target before the portal mounts, or pass the element itself.

### SW205 — unknown `Activity` mode

`mode` must be `"visible"` or `"hidden"`. Anything else is treated as `"visible"`.

### SW206 — `Virtual` sizes

`itemHeight` and `containerHeight` must be positive numbers of pixels. They are read once, when the list mounts; without them rows cannot be laid out, and the list fails.

### SW207 — `Dynamic` got an element instead of a component

A zero-argument function on `component` is called as a getter, so `Dynamic` receives what it returns. Pass a component: `cc(...)`, or a function that takes props. SW106 reports the inline form at compile time.

### SW208 — effects still queued after a flush

One flush runs the queued effects, then up to 10 more passes for effects queued meanwhile. If effects are still queued after that, an effect almost always writes a signal it reads (`effect(() => { n.value = n.value + 1; })`), or two effects write each other's sources. The flush stops; those effects stay queued and run again on the next update, so the value keeps drifting. Derive the value with `computed`, or read the previous value with `peek()` or `untrack()`.

### SW209 — anonymous `island()`

`island(Component)` without `name` uses the component's display name. An anonymous component (`cc(() => …)`) has none, so the island gets a generated `island_<n>` name that the client registry passed to `hydrateIslands` cannot know, and it is not hydrated. Pass `island(Component, { name: "counter" })`, or define the component with a named function: `cc(function Counter() { … })`.

### SW210 — hydration mismatch in a compiled template

Hydration keeps the server's DOM by matching each compiled template against it. When an element's tag or a static text differs (the server and the browser rendered different content), the template is rendered again on the client and its server nodes are replaced: focus, scroll position and element references in that part are lost. Render the same content on both sides: no `Date.now()`, random values, `typeof window` checks or browser-only state while rendering; read those in `onMounted` instead. The message names the component.

### SW211 — `hydrate()` on a container that is already hydrated

The container already holds a Sinwan app (hydrated or mounted), and its server markers are used up: hydrating again would bind everything twice and break the content. `hydrate()` returns the existing app instead. Usually a module that calls `hydrate` itself plus `renderShell`'s boot script, or `hydrateIslands` called twice on the same root. Hydrate each container once; `unmount()` the app first to start over.

### SW212 — async component without server markers

The hydratable renderers wrap what an async component rendered in `<!--sinwan-a-->…<!--/sinwan-a-->`, so hydration can adopt those nodes when its promise resolves. This server HTML has no such markers (it comes from an older renderer, or was post-processed): the component's server nodes stay static. Render the page with the same Sinwan version's hydratable renderers, and keep HTML comments (minifiers often strip them).

### SW213 — a form action returned a URL

`action` on `<form>` and `formAction` on `<input>` and `<button>` take a URL or a function to run on submit. A plain function is always the second: it is never called while rendering, so `action={() => url.value}` has no URL. Pass the string, signal or computed itself (`action={url}`), or a live read in compiled JSX (`action={url.value}`, sinwan-compiler 2.2.1 or later). The same happens to a live read passed to a component that spreads its props on the form or button; read the prop there instead (`action={props.action}`).
