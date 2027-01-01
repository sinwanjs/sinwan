# Changelog

All notable changes to **Sinwan** are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/) and Sinwan adheres to [Semantic Versioning](https://semver.org/).

## [2.9.0] — Late Parts

### Added

- **Late parts: a slow `<Suspense>` no longer holds up a server page.** With the new option `late`, the content of every `<Suspense>` loads beside the page, all at the same time. What is not ready is shown as its fallback at once, and its content follows at the end of the same response, where a small script puts it in its place. The page can be used before the last part is there, hydration keeps the server's elements, and the browser requests no data again. A page with parts of 0.5, 1.5 and 3 seconds is there after about 20 ms and complete after 3 seconds. Options: `timeout` (10 seconds), `nonce`, `onError`, which may answer with `{ redirect }`. Available on `streamShell`, `streamPage`, `streamHydratablePage`, `streamHydratableNode`, and on `renderToReadableStream` and `renderToPipeableStream` of `sinwan/react`. Off by default. See "Slow parts later" in the README.
- **`prepareShell(options)`**: `streamShell` that gives the stream only when everything outside the late parts is rendered, and rejects when that fails, so a real 404 or 500 is still possible. Head elements of the components stand in the `<head>`.
- **`LATE_SCRIPT_HASH`** (`sinwan/server`) for a Content Security Policy, and the types `LateOptions`, `LateAnswer` and `StreamRenderOptions`.
- **`useEventSource`** (`sinwan/hook`): server-sent events as signals. Named events, a reactive URL, `parse`, and `autoReconnect` for the answers after which a browser never connects again. Its options for that are `ReconnectOptions`, the same as those of `useWebSocket`.
- **`openDevice(kind, constraints?)` and `closeDevice(kind)`** in `useWebRTC`: open a camera or microphone during a call that started without it, and really stop one, so that its light goes off. `setVideoEnabled` only sends black pictures. Both fit with a shared screen.
- **`hydrateIslands(…, { onHydrated })`**: called for every island once it is live, also for those that arrive in a late part.

### Changed

- **Streams send the content of a signal or getter piece by piece.** `{open.value && <Suspense>…}` was rendered whole before anything of it was sent.
- **Some generated numbers in server HTML are counted in document order now**: in streams `useId` values, text marker numbers and component marks, when something async stands before them. They match what the browser counts.
- **`useId` values of components inside an `<ErrorBoundary>` or a promise given as a child are different** (`:t0.E0.1-0:`, `:t0.P0.0-0:`): these count from their own position. Values are only stable within one version, so render and hydrate a page with the same one.
- **Hydratable HTML has comments around every `<ErrorBoundary>`**: `<!--sinwan-e-->…<!--/sinwan-e-->`, or `<!--sinwan-ef-->` when its fallback stands there. `renderToString` and `streamPage` write none. HTML without them still hydrates.
- **Rows of `<For>`, `<Index>` and `<Virtual>`, children of a fragment and slots of a compiled template are started at the same time by `renderToHydratableString` and `renderShell`.** They waited for each other.
- **Content of an `<ErrorBoundary>` that failed only on the server is rendered in the browser** and takes the fallback's place. While it loads, the server's fallback stays.
- Two components that request the same URL at the same time in one render with late parts share the request.
- A render that is aborted now aborts the `useFetch` requests it still waits for.

### Fixed

- **A hydrated `<Suspense>` that loaded again lost its context.** Its content and fallback got the default of `inject` instead of the value from `provide`, and SVG content was drawn as HTML.
- **A hydrated `<Suspense>` drew all its content again when a signal read inside it changed**: an `<input>` in it lost its text and the focus.
- **An async component that was removed before it had finished hydrating left its server elements on the page.**
- **`<title>`, `<meta>` and stylesheets the server had written into the `<head>` were moved to its end by hydration.** They stay where they are.
- **An `<ErrorBoundary>` whose content throws could show its fallback or text twice after hydration**, lose what stands behind it, or keep event handlers of the failed content on the fallback. Content before the failing component had already taken nodes of the fallback.
- **`<Suspense>` around an `<ErrorBoundary>` with async content showed the error fallback while loading**, with the text "[object Promise]", and kept it beside the content. The `<Suspense>` waits now.
- **`Show`, `Switch`, `For`, `Index`, `Key`, `Dynamic`, `ErrorBoundary` and getters inside an `<svg>` drew HTML elements when they changed after hydration**, which are invisible there.
- **A component that a getter showed after hydration had no component around it**: `inject()` gave the default instead of the value from `provide` (so `useRouter()` failed in it), and it was not ended with the page. This concerned `{() => …}`, a `computed` with content, and everything inside a compiled binding.
- **`useId` could differ between server and browser** when something slow stood beside other content, or content of an `<ErrorBoundary>` failed.
- **Text of a getter that returns a getter or a signal was there twice after hydration** in compiled JSX: `{() => props.label}` where `label` is itself a getter. Bindings of the compiler showed the source of the function, and so did server HTML for a signal that holds a getter. The server and hydration now read such values all the way, as `mount` does.
- **Attributes with such a value were missing in hydratable HTML** until the page was hydrated (`title={() => props.title}`), and a `class` held the names of a signal's own fields.
- **A `<Suspense>` in content that an `<ErrorBoundary>` had thrown away logged an `insertBefore` error** when its promise settled.
- **Rows of a hydrated `<For>` whose content is a fragment changed places at the first update**: the last row jumped to the front. This concerned rows that are a component returning `<>…</>`, a fragment or an array. Hydration put the mark of a fragment behind its content, and lists expect it in front.
- **Sharing the screen in a sound call replaced `remoteStream` of the other side** by one without the sound. The screen joins the stream that is there.
- **`remoteTracks` kept a track the other side had taken away**, such as a screen that is no longer shared.
- **A camera, microphone or screen stayed on when the call ended while the browser still asked for it** (`shareScreen`, `switchDevice`), and a device opened by `switchDevice` stayed on after a call that was started with your own stream.
- **A component whose root is a `<select>`, `<title>` or `<textarea>` had no `data-sinwan-id` in streamed HTML**, unlike in `renderToHydratableString`.

## [2.8.2] — Types With NodeNext

### Fixed

- **TypeScript found no types in projects with `module` or `moduleResolution` set to `Node16` or `NodeNext`.** `import { signal } from "sinwan/reactivity"` failed with TS2305 ("has no exported member"), and every JSX element was `any`. The declarations of 13 of the 14 entries, and three files behind them, imported each other without a file ending, which Node's rules do not resolve. They now name the file. Projects with `moduleResolution: "bundler"` were not affected, and nothing changes when an app runs.

## [2.8.1] — Blocks in List Rows, Live Form Actions

### Fixed

- **`<Dynamic>`, `<Key>` and `<Suspense>` directly in a `<For>` or `<Index>` row broke on their first change.** `Dynamic` disappeared when its component changed, `Key` when its key changed, and a `Suspense` waiting on a promise kept its fallback forever (`insertBefore` … "is not a child of this node" in the console). Rows are first rendered in a fragment that is then moved into the page, and these blocks kept inserting into the emptied fragment. They now insert where the row is, as `Show`, `Switch` and `For` already did.
- **A form's URL was lost when it was read live.** `<form action={url.value}>`, `action={signal}` and `action={computed}` were taken for a function to run on submit: no `action` attribute, on the client or in server HTML, and submitting did nothing. The URL is now written and followed, and the browser sends the form. A live value may also hold a function, which runs on submit, or switch between the two. The same goes for `formAction` on `<input>` and `<button>`. **`action={url.value}` in compiled JSX also needs sinwan-compiler 2.2.1**, which marks it as a read; a signal or computed passed as is works with any version.
- **`<form action={null}>`** threw on submit; it is now a form without an action.
- **A lowercase `onsubmit` was dropped on a form whose `action` is a function.** It now runs before the action, like `onSubmit`.
- **Server HTML did not block a `javascript:` URL in `formAction`**, as it does for `action` and `href`: the check missed the camel-case name.

### Added

- **SW213** (development): a function given as `action` or `formAction` returned a string on submit. It is probably a getter for a URL, which is not used.

## [2.8.0] — Computeds That Stop Unchanged Updates

### Changed

- **Readers of a `computed` no longer re-run when its result did not change.** Before, any change to a computed's sources re-ran every effect (and every computed) that read it, even when the getter returned the same value: `const isOdd = computed(() => n.value % 2 === 1)` re-ran its readers when `n` went from 1 to 3. Now each signal and computed carries a version that only goes up when its value actually changes (`Object.is` for computeds), and a scheduled effect compares the versions it read before running. A chain stops at the first computed whose result is unchanged. Effects that read signals directly behave as before. A getter that returns a new array or object on every run (`items.value.filter(…)`) still counts as changed.

### Fixed

- **Disposing many effects that read the same signal was quadratic.** Each dispose searched the signal's whole subscriber list: disposing 20,000 effects of one signal took ~92 ms (5,000: ~6 ms), which hit unmounting large lists whose rows read a shared signal (selection, theme). A disposed effect is now only counted, and dead entries are dropped in one pass once they are half the list: 20,000 now take ~1.3 ms. Subscribers stay a dense array (2.x Create 10k optimisation kept).
- **Re-running an effect scanned every other subscriber of each signal it read.** Updating one signal read by 10,000 effects took ~45 ms; it now takes ~0.8 ms. An effect now checks its own few dependencies to know whether it is already subscribed.
- **TypeScript 7.1 could fail on Sinwan's JSX types with TS2589 ("Type instantiation is excessively deep").** `JSX.IntrinsicElements` has a custom-element index signature, so TypeScript reads the type of every tag when it checks it, including in a project's own augmentation of `JSX.IntrinsicElements` (the documented way to type a custom element). Each tag's props were an inline `MergeAttrs<…>` type, so that read expanded all 176 tags at once; with TypeScript 7 checking files in parallel, it crossed the instantiation limit depending on how files were split between checkers (an augmentation against 2.7.4 failed on every run with TypeScript 7.1.2). Each tag's props are now a named interface, which TypeScript resolves lazily. The props themselves are unchanged.
- **An effect that caught a throwing computed was never told when the computed recovered.** After the getter threw, later source changes were not passed on, so the effect kept its error state until something else it read changed. A failed computed now notifies its readers on every source change and counts recovering as a change.

## [2.7.4] — Focusable SVG Elements

### Fixed

- **`tabIndex` on an SVG element did nothing.** The client renderer wrote the JSX name as the attribute: HTML lowercases attribute names, so `<div tabIndex={0}>` worked, but SVG names are case-sensitive and browsers ignore an SVG `tabIndex` attribute, so `<g tabIndex={0}>` (a focusable edge, a chart mark) never took keyboard focus. The renderer now writes `tabindex`, on both the element path and compiled template slots, and removes a camel-case `tabIndex` placeholder left on an SVG element by a parser that keeps case (happy-dom). The server renderer already produced working markup (the HTML parser lowercases it). Found in sinflow, whose edges are SVG groups.

## [2.7.3] — Portals Into Another Namespace

### Fixed

- **A `<Portal>` inside `<svg>` created its children as SVG elements even when its target is HTML** (and the reverse: a portal in HTML into an `<svg>` target created HTML elements). The children took the namespace of the place the portal sits, not of the element they are rendered into, so an HTML label portaled out of an SVG edge or chart was an unknown SVG element and did not render. Portal children now take their target's namespace (`<svg>` and `<math>` targets, HTML otherwise; `<foreignObject>` children are HTML), on mount, on hydration and when `mount` changes.
- **`getParentNamespace` no longer needs a global `Element`**: it tells elements apart by `nodeType`, so rendering into a DOM from another window (or a test DOM) does not throw.

## [2.7.2] — SVG Attributes Without DOM Properties

Types only; no runtime change.

### Fixed

- **SVG attributes with no DOM property of the same name did not type-check**: `<marker orient="auto">`, `<svg xmlns="…">`, the animation attributes of `<animate>`, `<animateTransform>` and `<animateMotion>` (`attributeName`, `from`, `to`, `by`, `dur`, `begin`, `end`, `values`, `keyTimes`, `keySplines`, `keyPoints`, `calcMode`, `repeatCount`, `repeatDur`, `restart`, `attributeType`, `type`, `path`, `rotate`) and the filter inputs (`in`, `in2`, `stdDeviation`). The JSX types derive most props from the DOM element's properties, and these exist only as attributes (`SVGMarkerElement` has `orientType`/`orientAngle`, filters have `in1`/`stdDeviationX`). The renderer already wrote them with `setAttribute`; only TypeScript rejected them. They are now in `SVGAttributes`.

## [2.7.1] — Agent Docs for sinwan-compiler 2.0

Docs only; no runtime change.

### Fixed

- **`agents/llms.txt` "Start here" said a body-level `const` reading reactive state is a snapshot.** With sinwan-compiler 2.x (and bun-plugin-sinwan / vite-plugin-sinwan 2.x), derived locals are on by default: `const total = price.value * qty.value` and `const v = props.x` become getters and stay live. The rules now say which locals stay live, which are read once (a call to your own function, SW110; a setup `if`), and how to mark an intended one-time read (`/* sinwan-snapshot */`).
- **`agents/component/llms.live-props.txt`**: the first example printed `first=0` for `const snapshot = value`, which compiler 2.x makes live (it printed `first=5`). It now shows a live `const double = value * 2` and a `/* sinwan-snapshot */` read, with the output it really prints (`n=5 double=10 first=0`). The pitfall on copying props is updated the same way.

## [2.7.0] — Computeds Owned by Their Component

### Changed

- **A `computed` created in a component setup is now disposed when the component unmounts**, like an `effect` created there. Before, a computed had no dispose and was never registered on the component's effect scope, so one reading a long-lived signal (a module-level store) stayed subscribed after unmount: a component mounted over and over (a route page, list rows) kept every copy alive and marked dirty on each change. Now its internal effect unsubscribes from its sources with the component, and the computed keeps returning its last value. Computeds created at module level, or outside a setup, are unchanged. If a computed created in a setup is kept elsewhere and must keep updating after the component unmounts, create it at module level instead. sinwan-compiler 2.0.0 emits such computeds for derived locals that use well-known reads (`const total = items.value.reduce(…)`).
- **`DIAGNOSTICS.md`: SW110** now describes sinwan-compiler 2.0.0, where derived locals are on by default and SW110 also reports a `const` used in JSX whose initializer cannot be re-run.

## [2.6.2] — Reactive Children and Signals That Become Elements

### Fixed

- **A compiled child that started as text or nothing rendered `[object Object]` when it became an element.** `{open.value ? <Panel /> : null}`, `{error.value ? <Alert /> : "OK"}` or `{loading.value ? "Loading…" : <List />}` bound a text node from the first value and wrote the element as text when the condition changed. The slot now turns into a node block the first time its value is an element, keeps its place between siblings, mounts the components it renders (their `onMounted` runs, the owner's `onUpdated` too) and switches back to text afterwards. Fixed on the client and after hydration. Children that started as an element were not affected. All 2.x versions had the bug.
- **A signal or computed holding an element was written as `[object Object]` on the server** (`renderToString`, `renderToHydratableString`, streams), as a JSX child or in a compiled slot. It is now rendered as that element, like a zero-argument getter.
- **A hydrated signal or computed child (uncompiled `h()`/`jsx()` children, React state getters) could only show text.** Switching it to an element showed `[object Object]`, and one holding `null` showed `null`. It now updates its text in place, turns into a node block the first time its value is an element, and hydrates an element written by the server as a block.
- **Hydrating a child that is an empty string took the next node** (its sibling's) as its own. It now gets an empty text node, like `null`.

## [2.6.1] — Agent Docs; Production Fixes for Activity, Islands, Suspense, Switch, ErrorBoundary, Virtual, DOM Props, SSR, Events, Img and sinwan/react

### Fixed

- **`Activity` lost component state in production builds.** Showing a hidden component re-runs its setup. `signal()` returned the component's previous signals only in development (HMR slots), so in production the replay created new ones: the kept DOM and its event handlers used the old state while the replayed effects restarted from the initial value and stopped seeing updates. Signals created during a component's setup are now registered on the instance in every build, and only during setup (signals created later, in list rows, lifecycle callbacks or effects, are not), so replays get the same signals back. Hydrated components register theirs too.
- **`island()` dropped reactive props.** A prop passed as a getter (`start={count.value}`) was serialized as nothing. Props are now read like `cc` props, and a Signal or Computed prop is serialized as its current value.
- **Every unnamed `cc` island was called `"component"`**, so two of them collided in the client registry. The default name is now the component's display name (`cc(function Counter() {...})` → `"Counter"`); an anonymous component gets `island_<n>` and **SW209** in development.
- **A nested async component that rejected was an unhandled promise rejection.** It now goes to the nearest `onError` (or is logged as `[Sinwan] Unhandled component error:`), like a synchronous setup error; the failed component never mounts.
- **`renderToString`, `streamPage` and `streamHydratablePage` rendered compiled JSX as nothing.** Compiled components return a server template on the server, which only `renderToHydratableString` understood. The static renderers now output its HTML (no hydration markers, no event attributes), and the hydratable stream outputs it with markers. Binding descriptors (`explicitBindings`) render through their getter.
- **Two instances of the same async component in one `<Suspense>` showed the same content.** The boundary cached resolved async components by component function, so `<UserCard id={1}/><UserCard id={2}/>` rendered user 1 twice. Results are now cached per instance (component and occurrence order in the attempt, which retries keep).
- **A rejected async component inside `<Suspense>` was an unhandled rejection, and the fallback stayed forever.** The rejection is now cached and retried like a resolution: the next attempt reports it once as that component's error (nearest `onError`, else logged), renders it as nothing, and shows the rest of the content.
- **A wrapper component returning `<Match>` in JSX rendered nothing in a client `<Switch>`** (not even the fallback), and on the server a false one rendered nothing instead of the fallback. JSX gives the element the `Match` function as its tag; Switch now accepts that form as well as `Match(props)`.
- **An `onError` in an ancestor took errors away from a closer `<ErrorBoundary>`**, which then rendered nothing. The nearest catcher now wins: walking up from the failing component, an `onError` inside the boundary handles it, otherwise the boundary does (client and hydration).
- **Errors caught by an `<ErrorBoundary>` were also logged** as `[Sinwan] Unhandled component error:`. They are not logged any more.
- **`<ErrorBoundary>` only caught errors thrown while it rendered.** An async component that rejected (with or without `<Suspense>`) or a component rendered later inside it (a `<Show>` toggle) went past it to `onError` or the console. The boundary now renders its content under a scope instance placed between its owner and the content, so every later error inside it finds the boundary by the same nearest-catcher rule as `onError`, and shows the fallback; `reset()` renders the content again. Components inside a boundary now have that scope as their parent instance.
- **A synchronous error left the content rendered before it on screen** next to the fallback (siblings before the failing component, a parent element). The boundary now removes it and unmounts the components it created.
- **A hydrated `<ErrorBoundary>` whose children throw showed its fallback twice** (the server's and a new one). The fallback is now hydrated onto the server HTML.
- **`<Virtual>` rows kept a stale `index()`** when items were inserted before them; each row now has an index signal. A hydrated `<Virtual>` without `by` kept rows by position and could show old items; it now uses the client's row identity (the key and the same item).
- **`dangerouslySetInnerHTML` did not work in compiled JSX**: the browser got a `dangerouslysetinnerhtml="[object Object]"` attribute and the server an empty element. `innerHTML` and `dangerouslySetInnerHTML` are now content props on every path (templates, spreads, the three server renderers, hydration), reactive, and never attributes. A placeholder attribute left by older compiled code is removed. With sinwan-compiler 1.5.1 a static `innerHTML="…"` is no longer written as an attribute either.
- **`dangerouslySetInnerHTML` logged a `console.warn` on every render, in production too.** Nothing is logged now.
- **`safeHtml()` / `raw()` rendered as escaped text on the client** while the server wrote HTML. The client now parses and inserts it (in the SVG namespace inside SVG); hydratable server output wraps it in `<!--sinwan-h-->…<!--/sinwan-h-->` so hydration reuses exactly those nodes (`stripMarkers` and `renderToStaticMarkup` remove them).
- **`render(node, container)` never fired `onMounted` / `onUnmounted`.** It now gives the tree a hidden root instance. JSX built outside any component (the argument of `render(<App />, el)`) is built when it is first rendered, so its components get that parent.
- **`className` rendered a literal `classname` attribute.** It is an alias of `class` (runtime, templates, server; static values need sinwan-compiler 1.5.1).
- **Numbers in `style` objects had no unit** (`fontSize: 12` was ignored by browsers). They now get `px`, except unitless properties (`opacity`, `zIndex`, `flex`, `lineHeight`, …), `0` and custom properties (runtime and server; static objects with sinwan-compiler 1.5.1).
- **A handler chosen by reactive state (`onclick={mode.value === "a" ? save : cancel}`) was bound once.** sinwan-compiler 1.5.1 wraps such handlers on intrinsic elements in a dispatcher that picks the handler when the event fires.
- **Hydration replaced the server DOM of compiled templates instead of reusing it.** Only templates whose slots were all reactive text were bound in place; any other (no slots, an attribute, an event, a ref, a component or nested element) was rebuilt on the client and swapped in, so focus, scroll position and element references taken before hydration were lost. Hydration now walks each template's parsed structure next to the server DOM: elements are matched and get their slots bound, static text is taken (split where the parser merged it with a slot's text), and each child slot consumes exactly what the server rendered for it. On a mismatch the template is rendered again as before, with **SW210** in development. A content prop whose HTML is unchanged keeps its nodes too.
- **JSX created while hydrating rendered as `[object Object]` when it appeared later** (a `Show` fallback after a toggle): it was a server template result, which the client renderer did not handle. It is now built live.
- **A temporary hydration fallback left hydration mode on** when it ran outside `hydrate()`; it now restores the previous mode.
- **A string child on the jsx path took a whole server text node during hydration**, even when the parser had merged it with the next child's text (`"Count: " + count`), so the reactive part did not update. The text node is split.
- **A signal holding `null` in a template child was server-rendered as the text `null`**; it is empty, as on the client.
- **`useFetch(...).json()` reported a JSON parse error instead of the HTTP error** when an error response's body was not JSON (a text 404 gave `"JSON Parse error…"`). The status is checked first: `error` is the `statusText` (`"HTTP 404"` when it is empty); a parse error is reported only for a successful response.
- **`useFetch` did not abort a running request when its component unmounted**, and the late answer still wrote `data`. It is now aborted and writes nothing.
- **`useFetch`'s `error` was an `Error` object through `createFetch` with per-call options** (a string otherwise). An `onFetchError` hook that leaves the error unchanged keeps the message; a hook that returns only `data` no longer clears `error`.
- **Only `renderToHydratableString` waited for `useFetch`.** `renderToString`, `renderPage`, `renderToHydratablePage`, the streams and the shell rendered the "loading" state, so the client fetched again; `renderShell` had no `baseUrl` and embedded no data. Every server renderer now runs components through one runner (`src/server/component.ts`): a component whose setup starts `useFetch` requests is set up again once they are done (per component, so a request that depends on another one is awaited too, up to 5 passes). All renderers take `{ identifierPrefix, baseUrl, out }`; `renderShell`/`streamShell` embed `<script id="__SINWAN_DATA__">` (`embedData`, default on).
- **`renderToString`, `renderPage` and `streamPage` threw on `onMounted`, `provide`, `inject`, `useId`** ("called outside of component setup"): they called components without an instance. They now run them under instances like the hydratable renderers.
- **Streams sent a compiled page in one chunk**, after every async part had resolved. A template is now written piece by piece: its static HTML up to each child slot, then the slot. The bytes equal the string renderers' (a hydratable getter child used different markers in streams before). An `ErrorBoundary` is rendered whole before it is written, so a child failing late no longer leaves part of its content next to the fallback.
- **`renderShell`'s default `bootScript: true` emitted nothing.** It now boots from the first module script in `scripts` (its `default` and `hydrate` exports). `hydrate()` on a container that already holds an app returns that app (**SW211** in development), so a module that hydrates itself is not hydrated twice.
- **Islands rendered nothing with `mount` and stayed static inside `hydrate`.** Both now render/hydrate the wrapper and the component; an island sees no `provide()` from the page (as on the server), and `hydrateIslands` skips islands that are already live (a second call used to break them). The default missing-island warning is development-only.
- **Async components broke hydration.** Without `Suspense` their promise reached `onError` as "[object Promise]" and the part stayed static; inside `Suspense` the content was rendered again with a false SW210. The hydratable renderers now wrap async output in `<!--sinwan-a-->…<!--/sinwan-a-->`; hydration keeps those nodes and hydrates them in place when the promise resolves, then fires `onMounted`/`onHydrated`. HTML without the markers stays static with **SW212** in development.
- **Server renders were never torn down**: effects created during a render stayed subscribed (an effect on a module-level signal ran again for every past request). A render now disposes its tree when it ends (effects stop, `onDispose` runs; `onUnmounted` does not), streams also when cancelled.
- **Effects created in component bodies during `hydrate()` kept running after `unmount()`**: hydrated components now own their effects, like mounted ones.
- **A component body read during `hydrate()` was tracked by the surrounding control-flow block**: changing a signal read in the body (`void trigger.value`) rendered the whole `Show`/`ErrorBoundary`/`Suspense` content again after hydration, which `mount` never does. Bodies now run once and untracked under both. Code that relied on it should read the signal where it is meant to be reactive (JSX, `computed`, `Show`).
- **A hydrated `Suspense` that suspended during hydration showed nothing when its retry suspended again** (the hydrated fallback was removed but still counted as shown), and content hydrated before the suspending child was never removed. Both fixed.
- **Stylesheets and async scripts rendered only for the first server request.** `<link rel="stylesheet" precedence>`, `<script async src>` and `<style href precedence>` were de-duplicated in sets shared by the whole process. On the server the sets are now per request (in the render's context); in the browser they still live for the page.
- **`<textarea value>` and `<textarea defaultValue>` were empty in server HTML**: the factory dropped the content the textarea enhancer gave (and sinwan-compiler 1.5.1 now routes a dynamic `defaultValue` through it). The value is the textarea's text on the server; textarea and title content is written without hydration markers.
- **`<select value>`/`defaultValue` and `<progress value>` had no effect in server HTML.** The matching `<option>`s get `selected` and the progress bar its `value` attribute.
- **Head elements stayed in the body during server rendering.** `renderShell` (and the new `hoistHead` option with `out.head`) now writes `<title>`, `<meta>`, stylesheets, async scripts and `style precedence` into `<head>`, marked `data-sinwan-head`; hydration adopts those copies.
- **`<title>{page.value} · Shop</title>` threw** ("must only contain a single string"). Text parts are joined into one text that follows the reactive parts; only element children throw.
- **A function `formAction` replaced the element's own `ref`**, and a `ref` object (`{ current }`) on an enhanced tag (`select`, `textarea`, `title`…) threw. Both refs work.
- **`null`/`false` between text children broke hydration** (`["Hello ", false, "world"]` on the runtime path or in a template slot array): the walker counted them as nodes. They are dropped by `normalizeChildren` and never claim a server node; the "expected <tag>" hydration warning is now SW210, development only.
- **The JSX types rejected what the runtime supports**: camelCase handlers (`onClick`, typed like `onclick`), `class`/`className` arrays and objects, `for` on `label`/`output`, numbers and `--custom` properties in `style`, `dangerouslySetInnerHTML`, custom elements (`<my-widget>`, `SinwanCustomElementProps`) and multi-part titles.
- **`useEvent`, `useEventNamespace` and `useEventOnce` leaked listeners during server renders**: they subscribed to the process-wide `globalEventBus` and unsubscribed in `onUnmounted`, which never runs on the server, so every request added listeners and server events reached past requests' handlers. Without a `bus` argument they now use the request's bus on the server (`getCurrentEventBus`), and every hook unsubscribes in `onDispose`, which also fixes **a component that never mounted keeping its subscription** (an async component unmounted before resolving).
- **`clear(event)` also removed the namespace subscriptions matching the event** (`"user:*"`, `"*"`), which then missed every other event. It removes only that event's listeners.
- **The event bus was untyped** despite its "type-safe" description: a handler with typed parameters did not type-check. `SinwanEventBus<Events>` takes an event map (names → argument tuples) that types `on`/`once`/`off`/`emit` and the hooks; on the untyped bus, typed handlers are accepted. New types `EventMap`, `NamespaceListener`; `Listener<Args>`.
- **A listener that threw stopped the other listeners.** `emit` now calls all of them, then throws the error (an `AggregateError` when several threw).
- **A listener subscribed during an `emit` ran in that same `emit`** (and could loop). `emit` calls the listeners subscribed when it started; `once` is removed before its listener runs.
- **`listenerCount`/`hasListeners` ignored namespace listeners.** They count every listener an `emit` would call.
- **Numbers in an `<Img>` `style` object had no unit** (`borderRadius: 8` gave `border-radius:8`). `getImageProps` now uses the same rule as every other element: `px` unless unitless.
- **The `<Img>` blur placeholder stayed when the image loaded before hydration**, and was removed for good after the first load. `<Img>` now remembers which `src` has loaded (from `onload`, or from the element being `complete` when its ref is set): the blur goes once the current `src` has loaded and comes back for a new `src` until that one loads. A user `ref` (callback or `{ current }`) still runs.
- **`<Img priority>` was preloaded only in the browser**, after the client bundle ran. The `<link rel="preload" as="image">` is now part of the rendered output, marked as a head element: `renderToString` writes it before the `<img>`, `renderShell` (and `hoistHead`) writes it into `<head>`, hydration adopts that copy, and in the browser it lives in `document.head` while the image is mounted.
- **A `style` that became empty left `style=""` on the element** (an `<Img>` without style had one on the client). The attribute is removed.
- **`useActionState` ran each action twice** when dispatched outside a transition, in every build: a development check called it once to see whether it was async. Each queued action now runs once; the development warning looks at that call.
- **`sinwan/react` hooks that return getters were typed as values.** `useTransition`'s `isPending` (`boolean`), `useActionState`'s state and `isPending`, `useDeferredValue` and `useSyncExternalStore` (`T`) and `useFormStatus`'s fields are `StateGetter`s, typed so now (also on the server, where some returned plain values), so TypeScript reports `isPending ? … : …` (always the first branch). New type `FormStatusGetters`.
- **`useOptimistic` never went back to the confirmed state.** It now applies the pending optimistic actions on top of the confirmed state (a getter, read live) and drops them when every running action has finished (transitions, `useActionState` actions and form actions are tracked, sync part and promise), or, outside an action, when the confirmed state changes.
- **`useLayoutEffect` ran during setup, before the component's DOM existed** (`ref.current` was `null`), and before `useInsertionEffect`. It runs at mount, then synchronously after the DOM updates when its dependencies change; its callback is untracked (only the dependencies re-run it).
- **`lazy` and `use(promise)` rejected server renders** with `[object Promise]`, and **rendered nothing forever without `<Suspense>`** in the browser. A component whose setup throws a promise now "suspends" (`src/component/suspend.ts`): the server waits and sets it up again (its HTML wrapped in `<!--sinwan-s:<tree position>-->…<!--/sinwan-s-->`), the client renders it like an async component, and hydration keeps the server nodes until the browser's promise settles (or steps over the markers when it does not suspend).
- **`cacheSignal()` was shared by concurrent server renders** (one module variable). It is the render's own signal (request context); every server renderer takes a `signal` option.
- **In development, `root.render(<B />)` after `<A />` kept A's hook state.** Fast Refresh now hot-swaps only a new version of the same root component (same function, its replacement, or the same name); another component is mounted fresh.
- **`createRoot`/`hydrateRoot` ignored `onUncaughtError`, `onCaughtError` and `onRecoverableError`.** They are called (uncaught errors instead of the log; errors caught by an `ErrorBoundary` or `onError`; hydration mismatches that were rendered again). `mount`/`hydrate` take them as `errors`.
- **`renderToReadableStream` fulfilled at the first chunk**, so a component error after it truncated the page. It fulfils when the shell is ready (everything before the first `<Suspense>`, or the whole page) and rejects if that fails; `allReady` fulfils when everything is rendered.
- **`renderToPipeableStream` rendered only after `pipe()`**, so React's `onShellReady() { pipe(res) }` hung. It renders at once; `onShellReady`/`onShellError` follow the shell.
- **Bootstrap tags were written unescaped** (`renderToReadableStream`, `renderToPipeableStream`, `prerender`): `<script`/`</script` in `bootstrapScriptContent` are escaped as React does, attribute values are HTML-escaped.
- **Resource hints (`preload`, `preconnect`, `preinit`…) did nothing on the server.** During a render that writes the `<head>` (`renderShell`, `hoistHead`) they go into it (marked `data-sinwan-hint`), and the browser does not add them again.
- **`useFormStatus` was page-wide**: every form's buttons showed pending, and overlapping submissions cleared it early. Each form has its own status (a form the component renders itself is not its form, as in React); form actions run as tracked actions.
- **`<ViewTransition>` class and event props were typed and described as supported but ignored.** They are removed from `ViewTransitionProps` (TypeScript reports them); the related types stay exported.
- **`cache()` on the server was shared by every request and never cleared.** It is per render (request); outside a render the function runs uncached, as React's.
- **The React component types could not be used as JSX**: `FC`/`FunctionComponent`/`ComponentType`, `memo`/`lazy` results and `Context`/`Provider`/`Consumer` returned `ReactElement | SinwanElement | null` (or `unknown`); they return `SinwanNode`. **`<Fragment>` was a TypeScript error** (typed `symbol`): it is a `FragmentTag` (a symbol typed with a component signature).
- **Hydration needed the `Text` and `Comment` globals** (a DOM given only as `document` failed); node kinds are checked by `nodeType`.
- **README "SSR and Hydration" imported `renderToHydratableString` from `sinwan/react`**; it is in `sinwan/server`.
- **`false` on an enumerated attribute wrote nothing**: `draggable={false}`, `spellcheck={false}`, `contentEditable={false}`, `autocorrect={false}`, `writingsuggestions={false}` left the browser default (images and links draggable, spellcheck on, an element in an editable parent editable). They are written as `"false"`, like `aria-*`, on the client and the server.
- **Removed the empty, unused `src/common/index.ts`.**
- **`useId` differed between a long-running server and the browser** (a process-wide counter). Under server renders and `hydrate`, ids are the component's tree position (`:t0.1-0:`), equal on both sides; `mount` keeps unique ids (`:s4-0:`). `ErrorBoundary` and `Match` are now handled the same way on both sides so positions match.
- **On the server, a sibling component got the previous sibling as parent** (its `provide` leaked into the next sibling), and **two renders running at the same time could see each other's `provide` values and fetch data**. The parent is now passed down explicitly, and request state is installed only while a setup runs; `useFetch` keeps its request's context across `await`.
- **Dynamic `htmlFor`, `defaultValue` and `defaultChecked` in compiled JSX were written twice on the server** (`<label for="" for="q">`). The placeholder is now found under the HTML name.
- **`$&`, `$'` and `` $` `` in values corrupted compiled-template server HTML** (string replacements). Values are inserted literally.
- **A text slot followed by an element whose only child is a slot lost that child's content on the server** (`<div>Hi {a}<p>{b}</p></div>` gave `<p></p>`). Slot positions are now resolved before any slot is filled.

- **An effect that writes a signal it reads froze the page after `flushSync()` or `batch()`.** Such an effect is a bug in the effect, and a normal flush stops it after 11 runs. But a synchronous flush left the scheduler marked as idle while it ran, so every write during it queued another microtask flush, and each of those queued the next one: timers and events never ran again. A flush now counts as scheduled while it runs, so writes made during it join it, and the 11-run limit ends the loop whatever started the flush. Effects that converge, `nextTick` ordering and the flush of later writes are unchanged.

- **`onDispose` doc comment** said `onUnmounted` does not run when an `Activity` hides the component; both run. Comment only.

### Added

- **`isHydrationMode()` is public** (`sinwan/renderer/web`): `true` during a whole `hydrate()`, component setup included, so a component can suspend on a load (throw its promise) instead of rendering a loading view while hydrating server HTML (sinwan-router 2.0.0's lazy routes do).
- **SW208** (development): effects still queued after the 11 passes of one flush, which almost always means an effect writes a signal it reads. They stay queued, as before, and run again on the next update.
- **SW209** (development): `island()` got an anonymous component, so its generated name cannot be matched by the client registry.
- **SW210** (development): a compiled template did not match the server HTML during hydration and was rendered again.
- **SW211** (development): `hydrate()` was called on a container that already holds an app; the existing app is returned.
- **SW212** (development): an async component's server HTML has no `<!--sinwan-a-->` markers, so its nodes stay static.
- **SW201** now also warns when a number or string `when` changed and the children do not receive the value (`<Show when={items.value.length}>` remounting on every length change).

- **Agent docs, shipped in the package (`agents/`).** Plain-text docs for coding agents that only have `node_modules/sinwan`: `agents/llms.txt` explains how Sinwan differs from React and indexes every doc, and each source file gets its own doc at the mirrored path (`src/reactivity/signal.ts` → `agents/reactivity/llms.signal.txt`) with a fixed layout: Purpose, API (public or internal), How it works, Examples, Pitfalls, Related. This release covers `sinwan/reactivity` (10 files), `sinwan/component` (9), `sinwan/dev` (2), `sinwan/control-flow` (88 files in 19 docs: one per component, covering its client, server and hydration files), `sinwan/renderer` (18), `sinwan/hook` (8), `sinwan/server` (7), `sinwan/hydration` (6), `sinwan/jsx-runtime` (4), `sinwan/event` (4), `sinwan/image` (4) and `sinwan/react` (67 files in 58 docs; `_internal/` and `_types/` share one doc each), and the internal `src/common` (6), `src/hmr` (2 files, one doc) and `src/types.ts` (`agents/llms.types.txt`): every source file now has a doc. Every example was run against the source.
- **Each documented `.d.ts` names its doc** (and so do the package entry files, such as `dist/jsx-runtime.d.ts`) in its first line (`/** Agent docs: node_modules/sinwan/agents/reactivity/llms.signal.txt … */`), written by the build (`scripts/write-agent-pointers.ts`). Types are otherwise unchanged.
- **Grouped agent docs** (`GROUPED` in `scripts/agents-map.ts`): a folder that is one unit, such as a control-flow component split into `client.ts`/`hydrate.ts`/`ssr.ts`, shares one doc named after the folder.
- **`bun run check:agents`** (`scripts/check-agents.ts`), run in CI, before publishing and by the test suite (`COVERED` also takes a top-level file, `types.ts`): fails when a documented folder has a source file without a doc, a doc without a source file, a doc missing a template heading or one of its file's exports, or a broken or missing link in `agents/llms.txt`.

## [2.6.0] — Switch Keeps Its Branch; More Development Warnings

### Fixed

- **`<Switch>` rebuilt the selected branch on every change.** Its effect cleared and rebuilt the content whenever any `when` it read changed, so `<Match when={count.value > 0}>` remounted its content (losing focus and local state) on every count change. Switch now selects the branch tracked and builds it untracked, and skips the rebuild when the same branch is selected with the same `when` value, as `<Show>` does. Reads inside a `Match` render prop no longer re-run the Switch either.
- **A component used as a `<Switch>` branch was set up twice.** To find Matches returned by wrapper components, Switch called each component child once, without its own instance, then rendered it, which set it up a second time (`<Switch><Match …/><Loading /></Switch>` fetched twice). Switch now probes a component child once, as a real component setup under the right owner. A Match wrapper's instance is discarded and its Match is used; any other component is mounted from that same setup, so setup runs once. Probe results are kept per child, so later Switch runs do not call the component again. A probe whose setup throws or is async falls back to a normal render, so error boundaries and Suspense behave as before. Server rendering, hydration, `resolveSwitchContent` and `findTruthyMatch` are unchanged.

### Added

- **Development warnings** (`DIAGNOSTICS.md`):
  - **SW201** now also covers the selected `<Match>`, and `<Key>` when it remounts for an equal copy.
  - **SW203**: `<For>` with `by` remounted rows whose key did not change, because their items are new objects (typically a refetch). Once per `For`, with the count.
  - **SW204**: a `<Portal mount="…">` selector matched no element.
  - **SW205**: an `<Activity mode>` other than `"visible"` or `"hidden"`.
  - **SW206**: `<Virtual itemHeight>` or `containerHeight` is not a positive number.
  - **SW207**: `<Dynamic component>` resolved to an element instead of a component (a zero-argument function is called as a getter), so nothing renders.

## [2.5.0] — Development Warnings

### Added

- **`sinwan/dev`**: `devWarn(code, message)` prints `[Sinwan] SW2xx: message` once per code and message, and `isDev()` says whether the development bundle is running. Both are no-ops in the production bundle (`__DEV__` is false there), so libraries such as sinwan-ui-core can report misuse without shipping the checks.
- **SW201, `<Show>` rebuilt its content for nothing**: in development, a `<Show>` whose `when` changes from one object to another warns when the rebuild was avoidable: the children do not receive the value (static children), or the new value is an equal copy (for example after a refetch). The message names the owning component. Focus and local state inside a rebuilt `<Show>` are lost, which before this showed up only as a UI bug.
- **`DIAGNOSTICS.md`** (in the package): every compiler (`SW1xx`, sinwan-compiler 1.4) and runtime (`SW2xx`) diagnostic, with its cause and fix.

## [2.4.2] — Reactive Template Slots Run Once

### Fixed

- **A reactive template slot ran its getter twice on first render.** A compiled template peeked each reactive child slot to choose between a text binding and a node block, then resolved it again to render. A getter that returned nodes (`<section>{props.content(x)}</section>`) therefore ran twice, and the components in the discarded first result were set up, with their side effects such as requests, without ever being mounted. Text getters also ran twice. Each slot now uses one effect, whose first run decides the mode and renders what it resolved; text slots keep the same fast text binding.

## [2.4.1] — Component Setup Runs Untracked

### Fixed

- **A component built inside a reactive getter could loop forever.** Compiled JSX builds a template, and the components in it, while the getter that returns it is still tracking. A setup that read a signal and later wrote it (a fetch hook reading `isFetching`, then starting a request) therefore re-ran the getter, which remounted the component, which fetched again, and the tab froze. A render prop returning an element that holds components (`content={(c) => <div><A /><B /></div>}`) hit this; one returning a single component did not. Component setup (`runComponentSetup`) and template construction (`_$createTemplate`) now run untracked, so setup runs once wherever the component is built. Effects created in setup still track their own reads, and a getter still re-renders when the values it reads itself change. Template `ref` callbacks no longer subscribe the enclosing getter either.

### Changed

- **`<Suspense>` re-renders only to retry a suspension.** Its render attempt runs untracked, so a signal read during a child's setup or lifecycle hooks no longer re-renders resolved content (before, it remounted the children and could suspend again). The branches that removed old content and re-showed the fallback after a successful render could no longer run and were removed.

## [2.4.0] — `<Img>`: Optimized Images (Bun)

### Added

- **`sinwan/image`**: `<Img>`, an `<img>` whose files are optimized by Bun's native `Bun.Image`.
  - **Static sources**: a string literal or an imported image file is rewritten by `sinwan-compiler` 1.3 and optimized by `bun-plugin-sinwan` 1.1 at build and in the dev server. The result is hashed WebP/AVIF/JPEG/PNG files, a ready `srcset`, the rendered size and an optional inlined blur.
  - **Runtime sources**: get a `srcset` from the loader. By default it points at `createImageHandler` from `sinwan-compiler/image`; `configureImages({ path, deviceSizes, imageSizes, quality })` changes that, and the `loader` prop replaces it per image.
  - **Props**:
    - `alt` (required by the types)
    - `width`, `height`, `quality`, `format`, `fit`, `aspectRatio`
    - `sizes` / `densities`, `placeholder` / `blurDataURL`
    - `priority`: eager, `fetchpriority="high"`, preloaded in `<head>` on the client
    - `loading` (default `lazy`), `decoding` (default `async`), `fetchPriority`
    - `fill`, `unoptimized`
    - native attributes (`class`, `id`, `aria-*`, `data-*`, `onload`, …) pass through
  - Responsive (`sizes`) images get `max-width:100%;height:auto`, so they follow their container.
  - In development, a missing `alt`, a runtime source without `width` or `fill`, or a runtime blur without `blurDataURL` is reported as `ImageUsageError`.
  - `getImageProps()` returns the plain attributes, for `<picture>` or CSS.
- **Vite**: run it on Bun (`bunx --bun vite`); `vite-plugin-sinwan` 1.1 then optimizes `<Img>` the same way. Vite on Node, or any other non-Bun host, fails with a clear error.

### Fixed

- **`captureOwnerStack()`**: an anonymous component (empty function name, no display name) is now listed as `at Anonymous`. Before, the frame was empty, because the fallback used `??` and an empty name is not nullish.

### Changed

- **Internal, no behaviour change**: branches that could not run were removed while covering every line with tests.
  - `<title>` reuses `normalizeChildren` (enhancers already receive normalized children).
  - `useFetch` parses the hydration payload once.
  - Suspense hydration shares one child-list helper.
  - JSX no longer copies children into component props (they are already there).
  - Stream aborts call `reader.cancel()` without a `try` that could never catch: the inner stream has no cancel hook, so it always resolves.
- **Tests only**: the `<Img>` and renderer stress tests restore the DOM globals (`Event`, `Node`, …) they replace with happy-dom's. The leaked `Event` failed nine `useWebRTC`/`useUserMedia` tests on CI, where those files run first.

## [2.3.1] — Compiled JSX Mounts Again After Its First Mount

### Fixed

- **A compiled JSX value mounted a second time rendered nothing.** A static `fallback={<p>…</p>}` compiles to one template result, created once. Mounting a template result moves its nodes out of its fragment, so after `<Show when>` turned truthy and then falsy again, the fallback came back empty, with no error. The same happened to any one JSX value placed in two spots. A template result now keeps the template and values it was built from: its first mount uses it as before, and every later mount (client render or hydration) builds a fresh copy with its own bindings. Unmounting one copy disposes only that copy's effects. Components and plain elements were never affected.

## [2.3.0] — Delayed Fallbacks for Show and Suspense

Sinwan 2.3.0 lets `<Show>` and `<Suspense>` wait before showing their fallback, so a loading state that ends quickly shows nothing instead of flashing a skeleton or spinner for a frame or two.

### Added

- **`<Show fallbackDelay={ms}>`**: when `when` turns falsy, nothing renders until `ms` milliseconds have passed, then `fallback`. If `when` turns truthy first, the fallback never appears. Each falsy period waits again; changing between falsy values (`null` → `false`) keeps the running wait. Unchanged truthy values still skip re-rendering, as before.
- **`<Suspense fallbackDelay={ms}>`**: when the children suspend, nothing renders until `ms` milliseconds have passed, then `fallback`; children that resolve first replace the empty slot directly. Retries that suspend again while waiting keep the same wait. Available from `sinwan/react` (`import { Suspense } from "sinwan/react"`), which forwards the prop to the core boundary.
- Both accept a number, a getter or a signal (read once per wait, untracked); `0`, a negative or a non-finite value keeps the immediate fallback (the default). Components inside a delayed fallback get their mounted hooks when it appears. Unmounting during a wait cancels it.

### Notes

- Client only. Server rendering is unchanged: `<Show>` renders the fallback for a falsy `when`, and `<Suspense>` awaits its children. Hydration adopts the server HTML (a server-rendered `<Show>` fallback counts as shown); the delay applies to later falsy periods and suspensions in the browser.
- No compiler change: `fallbackDelay={300}` is a plain prop, and a reactive expression is wrapped like any other prop.

## [2.2.0] — Realtime Hooks: WebSocket, WebRTC Calls, Media and Files

Sinwan 2.2.0 adds realtime hooks to `sinwan/hook`: a WebSocket client, one-to-one WebRTC calls with data channels, camera and microphone access, recording, and one file-transfer protocol for both channels. Every hook returns signals, works outside components (and during server rendering, where it stays idle), and cleans up when the calling component unmounts.

### Added

- **`useWebSocket(url, options)`**: `status`, `isOpen`, last `data` (through an optional `parse` for validation), `error`, `send` / `sendJson` with a queue while not open (`bufferLimit`), `open` / `close`, auto-reconnect with backoff (`autoReconnect: { retries, delay, onFailed }`), heartbeat with pong timeout (`heartbeat: { message, interval, pongTimeout, responseMessage }`), a reactive URL that reconnects when it changes, `binaryType` (default `"arraybuffer"`), and `onOpen` / `onMessage` / `onClose` / `onError` hooks.
- **`useWebRTC({ signaling, polite, configuration })`**: 1:1 calls with the "perfect negotiation" pattern (either side may start or renegotiate; simultaneous calls connect). `callState` (`idle`, `ringing`, `calling`, `connecting`, `connected`, `reconnecting`, `ended`, `failed`), `start` / `answer` / `reject` / `hangUp` (the other side gets `onRemoteHangUp`), `localStream`, `remoteStream`, `remoteTracks`, mute and camera toggles, `shareScreen` / `stopScreenShare`, `switchDevice` during a call, one ICE restart on failure, and pre-negotiated data channels for messages (`send`, `sendJson`, `onMessage`) and files (`sendFile`, `transfers`, `onFile`). Signaling is any `{ send, onSignal }` channel; `webSocketSignaling(socket)` uses a `useWebSocket` connection, and `isRTCSignal` validates incoming signals.
- **`useUserMedia()`**: `stream`, `start(constraints)` (prompts only when called, unless `immediate`), `stop`, `devices` kept current on `devicechange`, `error` (for example `NotAllowedError`). `stopStream(stream)` releases a stream's devices.
- **`useMediaRecorder()`**: records a stream into a `Blob` (voice notes, video messages), with `pause` / `resume`, a live `duration`, the first supported type from a `mimeType` list (`pickMimeType`), and `onData` / `onStop`.
- **File transfer on both channels** (`sendFile`, `transfers`, `cancelTransfer`, `clearTransfers`, `onFile`): chunked, with backpressure (it waits for the socket or data channel buffer to drain), progress updates about once per percent, cancellation in both directions, and receiver limits (`files: { maxFileSize, maxIncoming, chunkSize }`; default 50 MiB and 4 files).

### Changed

- **Release metadata tests**: Assert package version `2.2.0` and keep prior changelog headings including `## [2.1.3]`.

## [2.1.3] — `useFetch` Keeps the Latest Request's State

Sinwan 2.1.3 stops a `useFetch` request that a newer `execute()` replaced from writing over the newer request's result. Refetching while a request is in flight (a `refetch` URL change, a manual `execute()` after a reconnect, quick filter changes) no longer leaves a stale error or stale data behind.

### Fixed

- **Replaced requests overwrote the latest state (`hook/use-fetch`)**: every `execute()` aborts the previous request, but the aborted request's `catch` still ran afterwards and set `error` (through `onFetchError` too) and fired `onFetchError` listeners, after the newer request had already reset them. The page then showed an error (for example "network error") next to data that loaded fine. A replaced request that answered anyway (late response, body still streaming, or an async `afterFetch`) likewise overwrote `data`, `response` and `statusCode` and fired `onFetchResponse`. Only the latest `execute()` now writes state and fires `onFetchResponse` / `onFetchError`, the same rule `isFinished` already followed. A replaced `execute(true)` still rejects for its own caller, and `abort()` and `timeout` (no newer request) report the abort as before.

### Changed

- **Release metadata tests**: Assert package version `2.1.3` and keep prior changelog headings including `## [2.1.2]`.

## [2.1.2] — Label `htmlFor` Renders as `for`

Sinwan 2.1.2 writes the JSX prop `htmlFor` as the HTML attribute `for` in the browser, so `<label htmlFor="email">` is tied to its control. The server renderer already did this. Pair with **sinwan-compiler 1.1.3** to fix static `htmlFor` values in hoisted templates.

### Fixed

- **`htmlFor` on the client (`renderer/set-attribute`)**: JSX types name the label association prop `htmlFor` (the DOM property), but the client renderer wrote it with `setAttribute("htmlFor", …)`, which creates an `htmlfor` attribute that browsers ignore. Clicking a label did not focus or toggle its control, and assistive technology did not announce the label. `setSingleAttribute`, which templates, the element renderer and hydration all go through, now maps `htmlFor` to `for` for set, update and removal.

### Changed

- **Release metadata tests**: Assert package version `2.1.2` and keep prior changelog headings including `## [2.1.1]`.

## [2.1.1] — SVG Children of Compiled Templates Render as SVG

Sinwan 2.1.1 creates SVG elements in the SVG namespace when they come from a compiled template or are rendered into one, so `<svg><g>{paths.map((d) => <path d={d} />)}</g></svg>` paints. Already-compiled apps are fixed by upgrading; no recompile or compiler change is needed.

### Fixed

- **Templates rooted at an SVG element (`renderer/template`)**: The compiler hoists JSX such as the `<path d={d} />` inside a `.map()` into its own template whose markup starts with `<path>`. The runtime parsed that markup with `innerHTML` outside any `<svg>`, so the HTML parser created an HTML `<path>` that browsers never paint, and an icon built from an array rendered as an empty box. Templates whose root is an SVG-only element (`path`, `g`, `circle`, `rect`, `line`, `polygon`, `stop`, `linearGradient`, `use`, `text`, filter primitives, …) are now parsed inside `<svg>` and unwrapped. Tags shared with HTML (`a`, `title`, `script`, `style`) still parse as HTML, because the markup alone cannot say which one is meant. The parsed template stays cached per definition, so render cost is unchanged.
- **Template child slots keep the parent namespace (`renderer/template`)**: Element objects rendered into a child slot of hoisted `<svg>` or `<math>` markup (`SinwanElement` nodes from a getter, an array or `bindText`) were always created as HTML elements. Child slots now use the namespace of their parent element: SVG inside `<svg>`, HTML again inside `<foreignObject>`, MathML inside `<math>`.

### Changed

- **Release metadata tests**: Assert package version `2.1.1` and keep prior changelog headings including `## [2.1.1]`.

## [2.1.0] — SVG Presentation Attributes in JSX Types

Sinwan 2.1.0 types SVG presentation attributes under the names the renderer writes, so icons and logos can be written as plain JSX: `<path d="…" fill="url(#g)" stroke-width={2} />`.

### Added

- **SVG attributes (`jsx/jsx-types`)**: `d`, `fill`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `stroke-dashoffset`, `stroke-miterlimit`, `stroke-opacity`, `fill-opacity`, `fill-rule`, `clip-path`, `clip-rule`, `mask`, `filter`, `opacity`, `transform`, `transform-origin`, `stop-color`, `stop-opacity`, `flood-color`, `flood-opacity`, `lighting-color`, `marker-start` / `-mid` / `-end`, `font-family`, `font-size`, `font-style`, `font-weight`, `text-anchor`, `dominant-baseline`, `alignment-baseline`, `color-interpolation-filters`, `shape-rendering`, `text-rendering`, `paint-order`, `vector-effect`, `pointer-events`, `visibility`, `display`, `overflow`, `cursor` and `color`. Like other attributes, they accept getters, Signals and Computeds. Before, these were missing because they are not DOM properties, and `<path d>` or `<g fill>` failed typecheck.

### Removed

- **CamelCase SVG names (`jsx/jsx-types`)**: `alignmentBaseline`, `arabicForm`, `autoReverse`, `colorInterpolationFilters`, `dominantBaseline`, `fillRule`, `strokeLinecap`, `strokeLinejoin` and `textAnchor`. The renderer sets attributes by their exact name and converts camelCase only for `style`, so these typechecked but wrote attributes that browsers ignore (`strokeLinecap="round"` had no effect). Use the attribute names above. Real camelCase SVG attributes such as `viewBox`, `gradientUnits` and `preserveAspectRatio` are unchanged.

### Changed

- **Release metadata tests**: Assert package version `2.1.0` and keep prior changelog headings including `## [2.1.0]`.

## [2.0.3] — Virtual Empty Fallback Survives Clear → Refilter

Sinwan 2.0.3 keeps a single `<Virtual>` empty fallback across filter cycles: empty→empty keystrokes, clear (rows return), and a second empty filter all show one “No results.” state.

### Fixed

- **ARIA boolean attributes**: `aria-*={true}` renders `"true"` and `aria-*={false}` renders `"false"`. `null` and `undefined` still remove the attribute. Other boolean attributes and `data-*` keep presence (`""`) and removal.
- **Components inside compiled templates unmount with the template (`renderer/template`)**: A template child slot now unmounts whatever it mounted when the template is removed. Before, only nodes with a `dispose` method were cleaned up, so a component inside markup such as `<section><HoverCard /></section>` kept its `Portal` content in `document.body` after a route change. Open popovers, hover cards, and menus no longer stay on the next page or flash when the theme changes.
- **Virtual empty fallback (`control-flow/components/virtual`)**: Empty→empty effect re-runs leave the existing fallback in place. Leaving empty **parks** the fallback DOM without unmounting (compiled JSX templates cannot remount after their fragment is drained). Restoring the parked fallback on the next empty list shows “No results.” again after clear → refilter.

### Changed

- **Release metadata tests**: Assert package version `2.0.3` and keep prior changelog headings including `## [2.0.3]`.

## [2.0.2] — For/Index Empty Fallback No Longer Stacks

Sinwan 2.0.2 keeps a single empty-list fallback when `<For>` or `<Index>` re-runs while the list stays empty (for example DataTable filter keystrokes with no matches).

### Fixed

- **Empty fallback remount (`control-flow/components/for`, `control-flow/components/index`)**: When `each` re-evaluates to `[]` again, the existing fallback stays mounted instead of appending another copy. Transitioning from non-empty → empty still clears rows and mounts fallback once.

### Changed

- **Release metadata tests**: Assert package version `2.0.2` and keep prior changelog headings including `## [2.0.2]`.

## [2.0.1] — SSR Fills Omitted Class and Event Slots

Sinwan 2.0.1 fills hoisted `class` and `on*` slots when the template HTML has no empty placeholder. Pair with **sinwan-compiler 1.0.0**, which omits ` class=""` and ` onclick=""` from hoisted markup.

### Fixed

- **Omitted attr and event placeholders (`server/hydration-markers.ts`)**: `renderServerTemplate` still replaces a ` name=""` placeholder when it is present. When `class` or `on*` was left out of the HTML, the rendered attribute or `data-sinwan-ev` marker is inserted into the opening tag at `slot.path`. A missing element path leaves the HTML unchanged.

## [2.0.0] — ESM-only Runtime, Tree-shaken Control Flow, and List Identity `by`

Sinwan 2.0.0 is a breaking release of the local work after 1.5.1. The package ships as ESM only, drops `sinwan/store`, and renames list identity on `<For>` and `<Virtual>` from `key` to `by`. Control-flow primitives register themselves so unused ones can be tree-shaken, and the renderer, lists, events, and dependency tracking are rebuilt around the keyed-list paint path.

### Breaking

- **ESM-only package (`package.json`, `build.ts`)**: `"type": "module"`. `require("sinwan/…")` and the `dist/cjs` builds are removed. Each export resolves `import.development` and `import.production` to `dist/<entry>.development.js` and `dist/<entry>.production.min.js`.
- **`sinwan/store` removed**: `createStore`, `createMutable`, `modifyMutable`, `produce`, `reconcile`, and store `unwrap` are no longer exported.
- **Control flow moves to `sinwan/control-flow`**: `Show`, `For`, `Index`, `Switch`, `Match`, `Key`, `Dynamic`, `Portal`, `ErrorBoundary`, `Visible`, and `Virtual` (and their prop types) are exported from `sinwan/control-flow`. `sinwan/component` exports components, lifecycle, provide/inject, and islands only. Change `import { cc, For } from "sinwan/component"` to `import { cc } from "sinwan/component"` plus `import { For } from "sinwan/control-flow"`.
- **List identity is `by` (`For`, `Virtual`)**: The row identity prop is `by={(item, index) => …}`. JSX `key` is still a separate factory argument and the transform still strips it. `<For>` and `<Virtual>` read `by`, so list identity no longer collides with `IntrinsicAttributes.key`.

### Added

- **`sinwan/renderer/web`**: Hoist and template helpers (`_$createTemplate`, `_$bindText`, `_$bindAttr`, `_$bindStyle`, `_$bindClass`) ship on their own entry. `sinwan/renderer` stays the mount and render entry.
- **`createSelector` (`reactivity/selector.ts`)**: Solid-compatible keyed predicate. Subscribers for a key re-run only when that key’s selected state flips.
- **`effect(fn, { fixed: true })`**: Re-runs still track. Unsubscribe and resubscribe are skipped only when the dependency list is unchanged, and the run is isolated from an outer effect. Scalar text slots use this for stable single-dependency updates.
- **Control-flow registry (`control-flow/registry.ts`)**: Each primitive registers its client renderer on import. The renderer dispatches through the registry and does not statically import every primitive.

### Changed

- **Control-flow modules**: `Show`, `For`, `Index`, `Switch`, `Match`, `Key`, `Dynamic`, `Portal`, `ErrorBoundary`, `Suspense`, `Activity`, `Visible`, `ViewTransition`, and `Virtual` each live in `client` / `ssr` / `hydrate` modules under `src/control-flow/components/`. `sinwan/control-flow` exports `Show`, `For`, `Index`, `Switch`, `Match`, `Key`, `Dynamic`, `Portal`, `ErrorBoundary`, `Visible`, and `Virtual` as thin per-primitive re-exports, so an app that imports only `For` bundles only `For`. `Suspense`, `Activity`, and `ViewTransition` stay on `sinwan/react`. Shared mount, clear, and soft-show helpers live in `src/control-flow/shared/`. SSR imports the factory module, not the client renderers.
- **Document-delegated events (`renderer/events.ts`)**: Bubbling `on*` props use one document capture listener per event type (`$$click` and the same prefix for other bubbling events). `mouseenter`, `mouseleave`, `focus`, and `blur` stay on the element, because document capture cannot see them when the pointer hits a child.
- **Dense dependency subscribers (`reactivity/effect.ts`)**: `Dep.subscribers` and the per-run dependency buffer are arrays. `trigger` snapshots the list before notify. An empty subscriber list can run `onEmpty` so `createSelector` can drop unused keys.
- **Template slot resolvers (`renderer/template.ts`)**: Each template definition compiles its slot walkers once. Clones use those resolvers instead of walking the slot path on every `_$createTemplate` call.
- **`<For>` / `<Index>` DOM updates**: Appends go through one `DocumentFragment`. Clears delete the row range in one operation. A row with a single DOM root moves as that root. In-order placement uses prefix, suffix, and a two-node swap before falling back to a right-to-left move. A portal that mounts inside an existing row is detected on the next reconcile; later reconciles sync portal order. Clearing those rows removes the portal target anchors.

### Fixed

- **Fragment parent after `<For>` mount**: Inserting a mounted `<Show>` (or other block) after a `DocumentFragment` insert uses the live parent, so nested groups stay in place when a list row is mounted.
- **`streamPage` Activity and ViewTransition**: The non-hydratable stream renders `<Activity>` wrappers and `<ViewTransition>` content. Named transitions emit the view-transition wrapper; unnamed transitions emit their children.

### Internal

- Production bundles redirect `hmr/component-registry.ts` to the no-op stub (`hmr/component-registry.prod-stub.ts`). Development keeps the live registry.
- Hydration walk, SSR renderer, and SSR stream call the per-primitive hydrate and SSR modules instead of one control-flow file.
- Regressions cover the control-flow registry, `<For>` portal sync, the production HMR stub, list reconcile, template resolvers, delegated events, and `createSelector`.

---

## [1.5.1] — Reactive Child Untrack + Virtual Props Resolve

Sinwan 1.5.1 re-applies the `renderReactiveNodeToDOM` `untrack` fix that was documented as fixed in 1.4.1 but absent from the loaded `dist/`, and fixes `<Virtual>` crashing when the compiler wraps numeric props as zero-arity getters. Pair with **sinwan-compiler 0.4.0** (`@sinwan-pure` JSDoc annotation).

### Fixed

- **Reactive child mount untrack (`render-children.ts`)**: `renderReactiveNodeToDOM` tracks the reactive source, then `untrack`s while mounting the resolved tree (same pattern as Show/Portal). The `resolve(reactive)` call stays inside `withInstance` so async re-runs preserve the owner for child component injection; only `renderNodeToDOM` is untracked. This was documented as fixed in 1.4.1 but absent from the loaded `dist/` — re-applied 2026-09-14 after Resizable panel setup re-created panels in an infinite loop because `registerPanel` reads/writes `panels.value` during child setup, subscribing the reactive-block effect to itself.
- **Virtual props resolve (`render-control-flow.ts`)**: `renderVirtualBlock` now calls `resolve()` on `itemHeight`, `containerHeight`, `overscan`, and `minRendered` before use. Previously, when the compiler wrapped these props as zero-arity getters (e.g. `itemHeight={() => _$unwrap(props).itemHeight}`), the runtime used the function object as a number, producing `RangeError: Array length must be a positive integer of safe magnitude`.

### Internal

- Regression: `sinwan/__tests__/control-flow.test.ts` — reactive child mount does not resubscribe parent effect.
- Regression: `sinwan-ui/__tests__/data-table.test.tsx` — Virtual windows body rows with compiler-wrapped props.
- `bun test`: 3,019 pass / 0 fail. All `sinwan/src/` files at 100% line coverage. `bun run typecheck` clean.

---

## [1.5.0] — Derived Local Hydration

Sinwan 1.5.0 adds hydration support for plain zero-arity getter attributes so compiler-promoted derived locals (`derivedLocals: true`, **sinwan-compiler 0.3.2**) update attributes reactively after hydration. Pair with **sinwan-compiler 0.3.2**.

### Added

- **Plain getter attribute hydration (`hydration/walk.ts`)**: `hydrateAttributes` now recognizes plain zero-arity functions (not only signals, computeds, explicit binding descriptors, or React state getter markers) as reactive attribute sources and attaches an effect using `resolve(value)`. Previously, a plain getter attribute stayed at its server-rendered value after hydration while signal-backed text updated correctly.

### Internal

- Hydration regression: text, class, style, and boolean attribute updates after hydration; SSR DOM nodes are not replaced; event handlers and nonzero-arity callbacks are not invoked during hydration.
- Runtime integration: 9 tests covering the compiler-generated late-panel chain across all eight client/hydration × hoist × explicit-binding combinations, including late registration, collapse changes, a button click, panel replacement, and cleanup.
- Coverage expansion: `control-flow.test.ts` (list index accessors, `Virtual` SSR/scroll/hydration), `event-bus.test.ts` (namespace unsubscribe, manual `once` unsubscribe), `hmr/effect-disposal.test.ts` (Activity resume re-registration of effects and imperative handles), `integrations/react/hooks/use-state.test.ts` (additional reference/edge paths).
- `bun test`: 3,019 pass / 0 fail. All `sinwan/src/` files at 100% line coverage. `bun run typecheck` clean.

---

## [1.4.1] — Show/Portal Skip Descendant Remount

Sinwan 1.4.1 keeps `<Show>` and `<Portal>` children mounted when only a descendant signal changes. Presence overlays (Sheet, Dialog, Popover) can stay on the same DOM node through `data-state="closed"` instead of remounting as a new open layer. Pair with **sinwan-compiler 0.3.1** and **sinwan-ui** overlay Presence exit CSS (`overlay-exit-fill-mode.md`).

### Fixed

- **Show child mount (`render-control-flow.ts`)**: `renderShowBlock` wraps child render in `untrack` so only `when` drives remounts. Descendant `open` / `data-state` reads no longer resubscribe the parent effect and clear children.
- **Portal skip remount (`render-control-flow.ts`)**: `renderPortal` remounts children only when the mount **target** changes. Child mount is `untrack`ed. Unrelated descendant signals update in place.

### Internal

- Regression: `Portal > does not remount children when a descendant signal changes` in `control-flow.test.ts`.
- Release metadata expects package version 1.4.1 and keeps the 1.4.0 changelog heading.

---

## [1.4.0] — Live `cc` Props

Sinwan 1.4.0 makes `cc` props live. App authors keep `value={framework.value}`; the compiler still wraps that as `() => framework.value`. Setup now reads that getter on every access without re-running the component, without VDOM, and without unwrapping Signal objects.

### Added

- **`createLiveProps` (`live-props.ts`)**: `cc` setup receives a Proxy over the raw props bag. Zero-arity function props are invoked (`unwrap`, not `resolve`). `'key' in props` inspects own keys on the raw bag (omitted vs passed). `set` / `defineProperty` / `delete` write through so JSX can inject `children`. `ownKeys` / descriptors enumerate the raw bag.
- **`createLiveRest` / `getSpreadProps` / `getRawProps` / `isLiveProps`**: Rest destructure hides omitted keys and stays live. JSX `{...props}` spreads the raw bag so native attributes keep getter functions. Wrapping an already-live object is a no-op.

### Changed

- **`cc` setup (`create.ts`)**: `fn(createLiveProps(props))`. `ComponentInstance.props` stays the raw bag (HMR, Activity soft-show, children inject).
- **`on*` callbacks**: `onclick` / `onValueChange` (DOM events and `on[A-Z]…` names) are never invoked as getters, including zero-arity `onclick={() => …}`. Value props such as `open` still unwrap.
- **Breaking for `cc` authors**: `typeof props.value === 'function'` no longer detects a getter. Intended. Passing a Signal object remains unsupported.

### Fixed

- **`useEffectEvent` arity (`use-effect-event.ts`)**: The wrapper preserves `fn.length` so a `(...args) =>` event is not treated as a zero-arity getter.

### Internal

- Added `live-props.test.ts` for omitted vs passed vs getter vs plain values, live DOM updates without remount, Signal pass-through, `on*` skip, SSR/hydrate/soft-show/HMR, and rest/spread identity.
- `bun test`: 2997 pass / 0 fail. `src/component/live-props.ts` 100% lines and functions. `bun run typecheck` clean.

---

## [1.3.3] — Reactive JSX Attribute Types

Sinwan 1.3.3 types native HTML/SVG attributes as `Reactive<T>` so getters, Signals, and Computeds match the renderer (`isReactive` / `resolve`) without cast helpers. Plain strings, numbers, and booleans still typecheck. Event handlers, `ref`, `children`, and `key` are unchanged.

### Added

- **Reactive JSX attributes (`jsx-types.ts`)**: Non-event native props, `class`, `style`, `data-*`, ARIA, and curated overlays (`role`, `popover`, `type`, …) accept `Reactive<T>` (`T | Signal<T> | Computed<T> | (() => T)`). `AllowString` / `ReactiveDomProp` / `MakeReactive` use tuple checks so `boolean` and callback unions do not distribute incorrectly. Enhanced extras that would collapse (`formAction`, `action`, `type`, progress `value`, link `disabled`, option `selected`) are `Omit`ted from native props and re-added as `Reactive` (or `never` for option `selected`). `on*` handlers stay `SinwanEventHandler`; they are not wrapped as `Reactive`.

### Internal

- Added regressions in `jsx-native-attrs.test.tsx` for getters, Signals, and Computeds on `class`, `disabled`, `aria-*`, `data-*`, `style`, input/textarea `value`, SVG `width`, and button `type`, plus a check that `onclick` remains a function type.
- `bun test --coverage`: 2982 pass / 0 fail. `src/types.ts` 100% lines and functions. `bun run typecheck` clean.

---

## [1.3.2] — Compiled `{children}` Node Trees

Sinwan 1.3.2 stops hoisted `_$bindText` child slots from stringifying element trees as `[object Object]` (for example a Menubar with File / Edit / View).

### Fixed

- **`_$bindText` object children (`template.ts`)**: A text binding whose getter returns an object or array is rendered with `renderNodeToDOM` instead of `String(resolved)`. Scalar strings and numbers still update `textContent` in place.

### Internal

- Added regressions in `renderer-1-0.test.ts` for node-tree bindText children and live scalar text updates.
- `bun test --coverage`: 2980 pass / 0 fail. `template.ts` 100% lines and functions. `bun run typecheck` clean.

---

## [1.3.1] — Uncontrolled Form Defaults & Select Attr Slots

Sinwan 1.3.1 applies JSX `defaultValue` / `defaultChecked` as real input IDL properties (including SSR HTML `value` / `checked`) and selects `<option>`s when a compiled template sets `value` or `defaultValue` on a `<select>`.

### Fixed

- **Input `defaultValue` / `defaultChecked` (`attributes.ts`, `attribute-utils.ts`)**: Attr slots and SSR serialized the JSX names. Browsers do not treat `defaultValue` as a content attribute, so hoisted `<input defaultValue="/api/hello" />` showed an empty field. `setSingleAttribute` now sets the `defaultValue` / `defaultChecked` IDL properties. SSR emits `value` / `checked`.
- **Select `value` / `defaultValue` (`attributes.ts`)**: HTML `value` on `<select>` does not select options. Attr slots now walk `<option>`s (including string arrays for `multiple`) and clear the selection when the value is omitted.

### Internal

- Added regressions in `patch-style.test.ts`, `renderer-1-0.test.ts`, `enhanced-elements.test.ts`, and `server-renderer.test.ts` for input defaults, SSR mapping, and select option selection.

## [1.3.0] — Key Remount Default, Keep-Alive Opt-In & Runtime Hardening

Sinwan 1.3.0 restores `<Key>` remount semantics when `cache` is omitted, makes keep-alive opt-in, and hardens hydration, compiled templates, stores, and the React-compatible layer. Callers that relied on implicit keep-alive must pass `cache={true}`.

### Changed

- **`<Key>` omitted `cache` remounts (`control-flow.ts`, `render-control-flow.ts`, `walk.ts`)**: `<Key when={...}>` without `cache` (or with `cache={false}`) fully unmounts and remounts on every key change, matching React keyed remounts and the original 1.1.0 `<Key>` contract. Keep-alive is **opt-in** via `cache={true}` — previous versions treated omitted `cache` as keep-alive (`cache !== false`), which parked hidden trees, leaked cached entries on unmount, and froze compiled JSX after a hide/show. `RouterOutlet` already passed `cache={false}` and is unchanged. Migration: pass `cache={true}` only where you need the previous keep-alive behavior.
- **`reconcile({ key: null })` positional matching (`store/modifiers.ts`)**: An explicit `key: null` now means positional matching (`pop`/`push` on shrink/grow). `options.key === undefined` still defaults to `"id"`. The documented null-key API was previously swallowed by `?? "id"`.

### Fixed

- **`<Key>` keep-alive compiled templates (`template.ts`, `instance.ts`)**: `_$createTemplate` no longer registers DOM-binding effects on the component instance scope, so `softHide` does not kill live bindings. While `softShowInstance` re-runs setup, template cloning is skipped (`_replayingSetup`) so a second fragment is not thrown away. Cached compiled JSX stays reactive after a key switch-back.
- **`<Key>` hydration first-run swap (`walk.ts`)**: Hydration now marks the initial key as already shown. The first effect only subscribes to `when` instead of detaching and reattaching the just-hydrated DOM (or remounting it when `cache` is false).
- **`<Key>` cache leak on unmount (`render-control-flow.ts`, `walk.ts`)**: Disposing a Key block unmounts every cached entry, not only the currently visible tree.
- **Owner lost on compiled reactive children (`render-children.ts`)**: `resolve(reactive)` now runs with the owner instance active, not only the subsequent render. Filtered or cleared lists in `_$createTemplate` keep provide/inject context.
- **`useActionState` queue drain (`use-action-state.ts`)**: Removed an unreachable `finally` re-queue. Items added during `await` are consumed by the existing `while` loop; a later `dispatchAction` starts a new drain when `running` is false.
- **Island hydrate `try/catch` (`islands.ts`)**: Removed a dead catch around `hydrate()`, which swallows errors and never rethrows, so the island `onError` path was unreachable.
- **SSR dummy hosts (`render-to-string.ts`, `render-to-static-markup.ts`)**: Named `ssrHostComponent()` is invoked after `createComponentInstance` so `useId` prefixing has a real host setup.
- **Layout / insertion effect registration (`use-layout-effect.ts`, `use-insertion-effect.ts`)**: Replaced the empty `() => {}` dispose marker with a `slot.registered` flag.

### Internal

- Expanded regression coverage for `<Key>` (omitted cache remount, keep-alive compiled templates, hydration identity, cache dispose), Fast Refresh (`createRoot` / `hydrateRoot` child slots, primitive roots, swap failure), React adapters (`memo` non-object props, prerender abort, readable-stream abort cleanup, `useDeferredValue` in a transition, `useLayoutEffect` SSR warning), hydration walk, SSR stream/shell/markers, store modifiers, `domOps` defaults, `on()` / scheduler / `signal.valueOf()`, and JSX `jsxIntrinsic`.
- Removed unreachable SSR/hydration arms (Virtual backward-expand after a `scrollTop = 0` window, `reconcileIntoRaw` object fallback, `resolveSlotValue` 0-arity function, hydration last-resort `insertBefore`, Virtual non-element scroll branch).
- `bun test --coverage __tests__`: 2965 pass / 0 fail. `bun run typecheck` clean.

---

## [1.2.7] — Hydration Marker Consistency, stripMarkers Completeness, Post-Hydration DOM Cleanup & Template Hoisting with Refs

Sinwan 1.2.7 fixes three hydration system issues — a case-sensitivity mismatch between client-side comment anchors and the SSR/hydration marker protocol, an incomplete `stripMarkers` function that left reactive block markers and runtime attributes in static markup, and SSR comment markers remaining in the DOM after hydration — and adds support for template hoisting with `ref` attributes, eliminating the `Cannot hoist element with ref` compiler warning.

### Added

- **Template Hoisting with Ref Slots (`template-protocol.ts`, `template.ts`, `walk.ts`)**: The compiler now emits a new `"ref"` slot type for elements with `ref` attributes instead of throwing `Cannot hoist element with ref` and skipping hoisting. The runtime `_$createTemplate` handles ref slots by calling `applyRef()` on the cloned element after template instantiation. The SSR renderer skips ref slots entirely (no `ref=` attribute in server output). The hydration walker binds refs to existing DOM elements during in-place hydration. Supports function refs, object refs, nested elements with correct path resolution, and combinations with attr/event/child slots. `walkToSlot` is now exported from `template.ts` for use by the hydration walker.
- **`stripMarkers` Test Coverage (`hydration-adapter.test.ts`)**: Added 6 new test cases verifying that `stripMarkers` removes `sinwan-r`/`/sinwan-r`, `data-sinwan-activity`, `data-sinwan-root`, `data-sinwan-island`, `data-sinwan-island-props`, and a combined test with all new markers in a single HTML string.
- **Ref Slot Runtime Tests (`hydration-template.test.tsx`)**: Added 4 tests covering function ref binding to cloned element, object ref binding, nested element ref with path resolution, and ref + reactive text slot combination.
- **Ref Slot SSR & Hydration Tests (`ssr-template.test.ts`)**: Added 3 tests: SSR serialization of ref slot (no ref attribute in HTML), SSR serialization of ref + attr slot combination, and in-place hydration of template with ref slot binding to existing DOM element.

### Fixed

- **Hydration Marker Case-Sensitivity Mismatch (`render-children.ts`, `render-element.ts`, `walk.ts`)**: The client renderer created comment anchors with UPPERCASE strings (`Sinwan-r`, `Sinwan-t`, `Sinwan-f`, `Sinwan-a`, `Sinwan-b`) while the SSR/hydration protocol used lowercase (`sinwan-r`, `sinwan-t`). The hydration parser in `markers.ts` checks for lowercase, so SSR markers were not recognized during hydration, causing the walker to create duplicate fallback anchors. All client-side `createComment()` calls now use lowercase strings, with `sinwan-r`/`/sinwan-r` using the shared `FUNCTION_MARKER_OPEN`/`FUNCTION_MARKER_CLOSE` constants from `markers.ts`. The `sinwan-t` template anchor (no index) is correctly distinguished from the `sinwan-t:N` text marker (with colon and index) — `parseTextOpenMarker` requires the colon prefix, so there is no collision.
- **Incomplete `stripMarkers` (`markers.ts`)**: The `DEFAULT_HYDRATION_ADAPTER.stripMarkers` function stripped `data-sinwan-id`, `data-sinwan-ev`, and `sinwan-t` markers but missed `sinwan-r`/`/sinwan-r` (function/reactive block markers), `data-sinwan-activity`, `data-sinwan-root`, `data-sinwan-island`, and `data-sinwan-island-props`. This caused `renderToStaticMarkup` to leave reactive block markers and runtime attributes in the output. All missing patterns are now stripped.
- **SSR Comment Markers Not Removed After Hydration (`walk.ts`)**: After hydration, the `sinwan-t:N` and `/sinwan-t` comment markers remained in the DOM — only `data-sinwan-*` attributes were being cleaned up. `hydrateReactiveText` and `hydrateServerTemplateResult` now remove the text markers after binding the reactive effect to the text node. The `sinwan-r`/`/sinwan-r` markers are intentionally **kept** — they are reused as `startAnchor`/`endAnchor` of the `MountedReactiveBlock` for reactive updates (the update effect inserts new content before `endAnchor`, and `removeMountedNode` uses the anchors to find the node range).

### Internal

- Updated `ssr-template.test.ts` to verify that `sinwan-t` markers are removed from the DOM after hydration while preserving text node identity and reactivity.
- `TemplateSlot.type` extended to accept `"ref"` in addition to `"child"`, `"attr"`, and `"event"`.
- All 2499 tests pass, typecheck clean.

## [1.2.6] — Template Slot Resolution, JSXFragment Compiler Fix, For Reconciliation Optimization & React API Expansion

Sinwan 1.2.6 fixes two compiler/runtime bugs — incorrect slot target resolution after child mutations and JSXFragment children being silently dropped in hoisted templates — optimizes `<For>` list reconciliation to minimize DOM mutations on array updates, tightens JSX runtime type safety, fixes README errors, adds `forwardRef` and `Children` to the React-compatible API surface, and brings pro-grade native HTML/SVG attribute typing and cast-free typed event handlers to JSX elements.

### Added

- **`forwardRef` (`sinwan/react`)**: React-compatible `forwardRef<T, P>(render)` that wraps a render function to receive a `ref` as its second argument, allowing parent components to access the underlying DOM element or imperative handle of a child component. Uses `REACT_FORWARD_REF_TYPE` symbol for identity. The wrapper transparently strips `ref` from props and passes it to the render function — no renderer changes needed. Supports ref objects, callback refs, `useImperativeHandle` composition, nested forwardRef, and SSR. Added `ForwardRefExoticComponent<P>` and `ForwardRefRenderFunction<P, T>` types to `_types/core.ts`. 15 tests covering reference metadata, ref forwarding (object + callback), props passthrough, no-ref rendering, useImperativeHandle integration, children handling, ref stripping, nesting, and SSR safety.
- **`Children` (`sinwan/react`)**: React-compatible `Children` utilities — `map`, `forEach`, `count`, `only`, `toArray`. Flattens nested arrays, filters out null/undefined/boolean nodes, and matches React's API exactly. 31 tests covering all five methods with single child, multiple children, null/undefined/boolean, nested arrays, and edge cases.

### Fixed

- **Template Slot Index-Shift Bug (`template.ts`)**: Fixed attr/event slot targets resolving to the wrong DOM element when a reactive child slot preceded them. Previously, `walkToSlot` traversed the live DOM tree after child slots had already inserted anchor comment nodes, shifting element indices. The template renderer now pre-collects all child slot comment markers (`collectSlotMarkers`) and pre-resolves attr/event slot targets before any child slot processing, ensuring slot paths remain stable regardless of insertion order.
- **JSXFragment Children Dropped in Compiler (`transform.ts`)**: Fixed `elementToHtml` silently dropping `JSXFragment` (`<>...</>`) children in hoisted templates. The child processing loop only handled `JSXText`, `JSXExpressionContainer`, and `JSXElement` — fragments had no case, so their children were skipped entirely (no HTML generated, no slot created, `childIndex` not incremented). This also corrupted slot paths for any siblings after the fragment. Extracted child processing into a reusable `childrenToHtml` helper that recursively inlines fragment children at the parent's path level, with correct `childIndex` tracking. Supports arbitrary nesting (fragments inside fragments). Affected only the compiler's template hoisting path; runtime, SSR, and hydration already handled `tag === ""` fragments correctly.

### Changed

- **`<For>` DOM Reconciliation Optimization (`render-control-flow.ts`)**: Replaced the full fragment shuffle (moving ALL nodes into a `DocumentFragment` and re-inserting at `block.endAnchor`) with per-node insertion that only moves nodes that are out of position. The new approach walks the new list right-to-left, tracking a `refNode` (starting at `block.endAnchor`), and for each record checks if its DOM nodes are already in the correct position before `refNode` — skipping the move if so. This reduces DOM mutations from O(2n) (remove + re-add all nodes) to O(k) where k is the number of actually displaced nodes. For a single item append, mutations drop from 8 to 2 (1 new item insertion + 1 text update for the count display). Applies to both client-side rendering and post-hydration updates via the shared `renderForBlock` function.

### Changed (cont.)

- **`<For>` Append-Only Fast Path (`render-control-flow.ts`)**: Added a dedicated fast path for the common case of appending items to the end of a list (e.g., `setArr(a => [...a, item])`). When the new array shares an identical prefix with the previous array and only has additional items at the end, the `<For>` renderer now renders only the new items into a `DocumentFragment` and inserts them once at `block.endAnchor` — skipping the full keyed diff and reorder loop entirely. Previously, appending a single item triggered the full diff path, which removed and re-inserted existing DOM nodes via the reorder loop, producing spurious `remove` + `insert` mutations. Now matches SolidJS `<For>` behavior: only the new item is inserted, existing nodes are never touched. Verified with `sinwan-scan` — no `removed child` mutations on append.

### Fixed (cont.)

- **`<For>` Swap Path Premature Return (`render-control-flow.ts`)**: Fixed two premature `return` statements in the swap DOM reorder path that left `lastList` stale and skipped `onMounted`/`onUpdated` lifecycle hooks when DOM nodes were missing (`nodeI`/`nodeJ` null) or detached (`parentNode` null). The swap path now updates `lastList`, fires `queueUpdatedHooks`, and sets `initialized = true` before returning, matching the contract of all other exit paths in `renderForBlock`.
- **`cc` Children Type Error (`create.ts`, `types.ts`)**: Fixed `Type 'SinwanNode | SinwanSlots' is not assignable to type 'SinwanNode'` — the `cc` factory and `SinwanComponent` interface typed `children` as `SinwanNode | SinwanSlots`, but `SinwanSlots` (a `Record<string, SinwanNode>`) is not a `SinwanNode`, so embedding `{children}` in JSX failed. Introduced `PropsWithAutoChildren<P>` conditional type that injects `children?: SinwanNode` only when `P` doesn't already declare a `children` key, letting users opt into named slots via `children?: SinwanSlots` in their props type. Constrained `R extends SinwanNode` and removed both `as any` casts from `cc`.
- **README Duplicate `mount` Import**: The Quick Start example imported `mount` twice — once from `sinwan/component` (which does not export it) and once from `sinwan/renderer`. Removed the incorrect `sinwan/component` import.
- **README Missing Positioning Section**: Added a "Why Sinwan?" section explaining the library's value proposition (no virtual DOM, fine-grained reactivity, React-compatible JSX, SSR/hydration, single dependency) — critical context for new users evaluating the library.

### Changed (cont.)

- **Shared Component Detection (`sinwan-compiler`, `vite-plugin-sinwan`)**: Extracted `collectExportedComponents` from `vite-plugin-sinwan/src/compiler/hmr.ts` into `sinwan-compiler/src/exports.ts` as a shared utility. Both Vite and Bun plugins can now import it from `sinwan-compiler` instead of duplicating Babel parsing logic. The Vite plugin's HMR module went from 135 to 51 lines. Added 9 tests covering named functions, named variables, default exports, export specifiers with rename, multiple components, non-component exports, unparseable code, and re-exports.
- **Unified React Export Cleanup (`react/`)**: Removed dead/duplicate exports found during an audit of the unified `sinwan/react` barrel (originally consolidated in 1.2.5):
  - **Duplicate `use` export**: `use` was exported from both `_client.ts` and `_shared.ts`. Removed from `_client.ts` (it's a shared API that runs on both client and server).
  - **Redundant `_shared.ts` re-exports**: `_server.ts` and `_static.ts` both re-exported `_shared.ts` via `export *`, but `index.ts` already exports `_shared.ts` directly — causing triple re-export. Removed the redundant re-exports from `_server.ts` and `_static.ts`.
  - **Duplicate `Usable` type**: `Usable` was exported from `_shared.ts` (via `_types/hooks.ts`) and also from `_type.ts` (via `_types/index.ts` → `_types/hooks.ts`). Removed from `_shared.ts` since `_type.ts` covers all types.
  - Updated all doc comments in `src/react/*.ts` from `sinwan/react-client` / `sinwan/react-server` to `sinwan/react`.
  - Fixed 3 test files (`use.test.ts`, `suspense.test.ts`, `use-deferred-value.test.ts`) that imported `use` from `_client.ts` directly — updated to import from `_shared.ts`.
- **JSX Runtime Type Safety (`jsx-runtime.ts`)**: Replaced all `any` types in the JSX factory functions with proper typed aliases. Introduced `JSXElementType` (`string | symbol | SinwanComponent<any>`), `JSXProps` (`Record<string, unknown>`), and `EnhancerFn` types. Updated signatures for `jsx`, `jsxs`, `jsxDEV`, `buildElement`, `jsxIntrinsic`, `normalizeChildren`, `stripChildrenProp`, `registerEnhancedElements`, and the `enhancedRegistry` variable. `normalizeChildren` now accepts `unknown` with explicit `SinwanNode` casts at the boundary instead of `any` passthrough. Key parameters now include `null` to match the TypeScript JSX transform's output for missing keys.
- **Scheduler `extractEffects` Simplification (`scheduler.ts`)**: Replaced the 14-line implementation with a 5-line version. Removed the redundant `size <= 1` early-return branch — sorting a 0-1 element array is trivially fast, so the optimization was unnecessary complexity.

### Internal

- Added 6 compiler tests for slot path generation: reactive child + attr sibling ordering, multiple reactive children, JSXFragment basic children, JSXFragment with reactive children (slot path verification), nested JSXFragments, and attr + event on same element after reactive sibling.
- Compiler tests: 102 pass / 0 fail.
- Added 9 tests for `collectExportedComponents` in `sinwan-compiler/__tests__/exports.test.ts`.

### Added (cont.)

- **Auto-`cc` Component Wrapping (`sinwan-compiler/src/auto-cc.ts`)**: New `autoWrapComponents()` compiler pass that detects exported uppercase functions returning JSX (0–1 params) and automatically wraps them with `cc(...)`, injecting `import { cc } from "sinwan/component"` only when needed. Previously, only functions explicitly wrapped with `cc(fn)` were treated as components by the compiler — a bare `export function App() { return <div/> }` was skipped entirely, so reactive expressions inside it were never wrapped. The pass is idempotent: it skips functions already wrapped with `cc(...)`. Wired into both `transform.ts` (before `wrapReactiveExpressions`) and `analyze.ts` (before `trackReactiveImports`). Exported from `sinwan-compiler/src/index.ts`.
- **`useFetch` as a Reactive Source (`sinwan-compiler/src/reactive-wrap.ts`)**: Added `sinwan/hook` to `REACTIVE_SOURCE_MODULES` and `useFetch` to `ImportNames` / `isReactiveSourceCall`. Previously, `const { data } = useFetch(...)` produced zero bindings because `sinwan/hook` was not in the reactive source module list, so `scope.bindings.size === 0` caused the function body to be skipped — reactive reads of `data.value` were never wrapped. Also added a `signalObject` binding kind for whole-shell useFetch returns used via property access (e.g., `const f = useFetch(...).json(); const { data } = f`).
- **`signalObject` Binding Kind (`sinwan-compiler/src/reactive-wrap.ts`)**: New binding kind for variables that hold a reactive shell object (e.g., the return of `useFetch(...).json()`), so that destructured members like `data`, `error`, `isLoading` are tracked as reactive signals and member-access reads (`data.value`, `error.value`) are wrapped in zero-arity getters.

### Fixed (cont.)

- **Optional Chaining (`?.`) and Non-Null (`!.`) Not Recognized as Reactive Reads (`sinwan-compiler/src/reactive-wrap.ts`)**: `isReactiveRead` / `getMemberExpressionRootAndPath` only matched `MemberExpression`, never `OptionalMemberExpression` or `TSNonNullExpression`. So `data.value?.message` and `state.user!.name` produced zero wrapped reads — the expression was passed through as-is, breaking reactivity for any code using optional chaining or non-null assertions on reactive sources. `getMemberExpressionRootAndPath`, `isReactiveRead`, `isReactiveValue`, and `transformPropMemberAccess` now walk `OptionalMemberExpression` and `TSNonNullExpression` nodes, unwrapping them to find the underlying reactive root.
- **Built-in Control-Flow Direct Reactive Children Not Wrapped (`sinwan-compiler/src/reactive-wrap.ts`)**: `isReactiveComponentProp` required a non-null `attributeName`, so direct child expressions of any component (including built-in control-flow like `<Show>`, `<For>`, `<Dynamic>`, `<Index>`) were skipped — `<Show when={data.value}>{data.value?.message}</Show>` compiled with `when` wrapped but `children` passed through as a bare expression, so `<Show>` rendered nothing even when `data` resolved. Direct reactive children of built-in control-flow components are now wrapped in zero-arity getters, matching the behavior of attribute props.
- **HMR Effect Duplication — `effect()` in Component Body Leaked Across Hot-Swaps (`reactivity/effect.ts`, `component/instance.ts`, `renderer/mount.ts`, `renderer/render-element.ts`, `react/create-root.ts`, `react/use-effect.ts`)**: `effect()` created directly in a component body returned a dispose function that was never captured, so the effect was never torn down on HMR hot-swap / unmount / Activity soft-hide. Each hot-swap added another live effect, so a single state change logged N times (once per accumulated version) — the exact bug reported in the Bun and Vite test apps (`[App] appCount changed` firing 2, 3, 4... times after successive edits). Introduced an **effect scope** (Vue/SolidJS pattern): `setActiveEffectScope`/`getActiveEffectScope` manage a global active scope anchored on `globalThis` via `Symbol.for("sinwan.effectScope")` (shared across bundle boundaries); `effect()` auto-registers its dispose on the active scope; `ComponentInstance` structurally satisfies the new `EffectScope` interface via its existing `effects: CleanupFn[]` field. Added `runComponentSetup`/`restoreEffectScope` helpers — the component instance is set as the active scope **only during the setup call**, then the scope is cleared before the render phase so renderer-internal DOM-binding effects (reactive text/attribute expressions) still go to `node.disposers` and survive Activity/Key soft-hide (which disposes `instance.effects` but preserves the DOM). Wired into all four setup call sites: `mount()`, `renderComponentToDOM()`, `hotSwapRootInstance()`, and `softShowInstance()`, plus `useEffect`'s `runEffect` so effects created inside a `useEffect` callback are also owned by the component. `ReactiveEffect.dispose()` is idempotent, so a manual `dispose()` call by the caller remains safe alongside scope disposal. 16 new tests across `__tests__/reactivity-effect-scope.test.ts` (scope API, auto-registration, idempotent double-dispose, no-registration outside a scope, computed unaffected) and `__tests__/hmr/effect-disposal.test.ts` (no duplication across repeated hot-swaps, disposal on unmount, body runs once on mount, DOM bindings survive Activity soft-hide/show, effects in `useEffect` callbacks, error-path scope restoration).

### Internal (cont.)

- Added 18 compiler tests in `sinwan-compiler/__tests__/transform.test.ts`: auto-cc wraps exported JSX-returning function, auto-cc skips already-cc-wrapped function, auto-cc injects `cc` import only when needed, useFetch destructure tracks `data.value` as reactive, useFetch whole-shell property access tracks `data.value`, optional chaining `?.` on reactive signal wrapped, optional chaining on mutable proxy wrapped, non-null assertion `!.` on reactive signal wrapped, `<Show>` direct reactive child wrapped, `<Show>` `when` prop wrapped, non-regression for plain (non-reactive) children, non-regression for event handlers, non-regression for plain identifiers, auto-cc + useFetch combined, nested optional chaining, `<For>` direct reactive child, `<Dynamic>` direct reactive child, and useFetch with `.json()` chain.
- Compiler tests: 137 pass / 0 fail (119 existing + 18 new). `bunx tsc --noEmit` clean.
- Rebuilt `sinwan-compiler/dist`, `bun-plugin-sinwan/dist`, and `sinwan/dist`.

### Added (cont.)

- **Native HTML/SVG Attribute Typing for JSX (`jsx-types.ts`)**: Wired curated, IDE-friendly attribute unions into every Sinwan intrinsic element so JSX feels native and pro-grade. Introduced a `MergeAttrs<P, Attrs>` helper that lets a curated attribute interface override the looser DOM-derived types from `NativeProps` (via `Omit<P, keyof Attrs> & Attrs`) while preserving `children`, `style`, `class`, `ref`, `key`, `data-*`, and all other native DOM properties. Added `AriaAttributes`, `HTMLAttributes`, and element-specific interfaces (`AnchorHTMLAttributes`, `ImgHTMLAttributes`, `InputHTMLAttributes`, `LinkHTMLAttributes`, `ScriptHTMLAttributes`, `StyleHTMLAttributes`, `OlHTMLAttributes`, `TableHTMLAttributes`, `TdHTMLAttributes`, `ThHTMLAttributes`, `DialogHTMLAttributes`, `IframeHTMLAttributes`, `AreaHTMLAttributes`, `MediaHTMLAttributes`) plus helper types (`Booleanish`, `AriaRole`, `HTMLAttributeReferrerPolicy`, `HTMLAttributeAnchorTarget`, `HTMLInputTypeAttribute`, the `AutoFill*` autocomplete union family, `CrossOrigin`). Every HTML intrinsic element now exposes its correct attribute unions (e.g. `<a target="_blank" referrerPolicy="no-referrer">`, `<img loading="lazy" fetchPriority="high" crossOrigin="anonymous">`, `<input type="email" autocomplete="off">`, `<ol type="a">`, `<td align="center" valign="top">`, `<dialog closedby="any">`) and every element gets the global `role`, `aria-*`, `popover`, `popoverTargetAction`, `inputMode`, `enterKeyHint`, `autocapitalize`, `contentEditable`, and `translate` attributes. All SVG intrinsic elements now expose `SVGAttributes` (`fillRule`, `strokeLinecap`, `strokeLinejoin`, `textAnchor`, `dominantBaseline`, `alignmentBaseline`, `colorInterpolationFilters`, `focusable`, etc.). Enhanced element props (`FormProps.action`, `InputProps.defaultValue`/`defaultChecked`/`formAction`, `ButtonProps.type`/`formAction`, `SelectProps.defaultValue`, `TextareaProps.defaultValue`, `OptionProps.selected`, `ProgressProps.value`, `LinkProps.precedence`/`disabled`, `StyleProps.precedence`/`href`, `TitleProps.children`) are preserved alongside the native attribute unions.
- **Cast-Free Typed Event Handlers (`jsx-types.ts`)**: Event handlers on JSX elements now automatically narrow `currentTarget` and `target` to the bound element type, eliminating the `event.target as HTMLInputElement` boilerplate. `<input oninput={(e) => { state.name = e.currentTarget.value; }} />` now compiles with no cast and no explicit annotation. Introduced `EventOf<H>` (extracts the native DOM event class from an `on*` handler property — the DOM lib already maps `onclick`→`PointerEvent`, `oninput`→`InputEvent`, `onkeydown`→`KeyboardEvent`, `onsubmit`→`SubmitEvent`, etc.) and `SinwanEventHandler<T, H>` (narrows `currentTarget: T` and `target: T` on the event). `NativeProps<T>` was restructured into two key-remapped mapped-type halves: event keys (`on${string}`) map to `SinwanEventHandler<T, T[K]>`, all other keys keep `AllowString<T[K]>`. This is honest with Sinwan's direct-binding model (`addEventListener` per element, no delegation) — `currentTarget` is always the bound element at runtime. Backward-compatible: parameter-less handlers (`onclick={() => ...}`) and explicit `event: Event` annotations still compile.

### Fixed (cont.)

- **`HTMLFormElement` Index-Signature `any`-Leak (`jsx-types.ts`)**: Fixed `HTMLFormElement`'s legacy `[name: string]` index signature (for `form["fieldName"]` access) silently leaking into `NativeProps` as a `[key: string]: any` member, which widened _every_ form prop — including all event handlers and non-event attributes — back to `any`, defeating typed events and attribute unions on `<form>`. Introduced `StripIndex<T>` (filters out `string`/`number` index signatures via key remapping: `[K in keyof T as string extends K ? never : number extends K ? never : K]: T[K]`) and mapped over `Omit<StripIndex<T>, …>` in both halves of `NativeProps`. This also fixed form's non-event props being silently `any` — a regression no runtime test could catch since `any` accepts everything.

### Internal (cont.)

- Added 12 type-level + runtime tests in `sinwan/__tests__/jsx-native-attrs.test.tsx` verifying native attribute unions are exposed on `<a>`, `<img>`, `<input>`, `<button>`, `<video>`, `<dialog>`, `<ol>`, `<td>`, `<div>`/`<span>` (global ARIA + popover), and SVG `<circle>`/`<line>`/`<svg>`, plus runtime passthrough of native attributes through `jsx(...)`.
- Added 10 type-level + runtime tests in `sinwan/__tests__/jsx-typed-events.test.tsx` verifying `currentTarget`/`target` narrowing on `<input oninput>`, `<button onclick>`, `<a onclick>`, native event class preservation (`PointerEvent` for `onclick`, `KeyboardEvent` for `onkeydown`, `SubmitEvent` for `onsubmit`), back-compat (parameter-less handlers and explicit `event: Event` annotations), and runtime handler passthrough.
- `sinwan` tests: 2470 pass / 0 fail (2448 existing + 22 new). `bun run typecheck` clean (only 3 pre-existing unrelated errors in `compiler-protocol-drift.test.ts` and `hydration-template.test.tsx`). `bun run build:types` clean — merged types ship in `dist/jsx/jsx-types.d.ts`.

---

## [1.2.5] — Fragment SSR, Hydration Control-Flow Fixes & Plugin-Free Fast Refresh

Sinwan 1.2.5 fixes a bug where JSX Fragments (`<>...</>`) were incorrectly rendered as literal text in the non-hydratable SSR string renderer, and brings hydrated control-flow components to parity with client-side rendering. After SSR hydration, editing, adding, or removing a single list item no longer destroys and recreates the whole subtree — preserving focus, scroll position, component state, and event bindings. This release also introduces **plugin-free Fast Refresh**: HMR updates now preserve component state without a compiler/Babel plugin.

### Added

- **Unified React Export (`sinwan/react`)**: Consolidated the React integration exports, which were previously split across four separate entry points (`sinwan/react-client`, `sinwan/react-server`, `sinwan/react-static`, `sinwan/react-type`), into a single `sinwan/react` barrel. All client hooks, server rendering APIs, shared adapters, static prerendering APIs, and React-compatible types are now importable from `sinwan/react`. The old sub-path entries were removed from `package.json` exports. The internal barrel structure (`_client.ts`, `_server.ts`, `_shared.ts`, `_static.ts`, `_type.ts`) remains for organization, but `index.ts` re-exports all of them.
- **Compiler Pass (`sinwan-compiler`)**: Auto-wraps reactive JSX expressions (`state.name`, `signal.value`, `getter()` calls, derived expressions) in zero-arity functions. Event handlers and plain identifiers are not double-wrapped. Added to `vite-plugin-sinwan` and `bun-plugin-sinwan`.
- **Plugin-Free Fast Refresh (HMR State Preservation)**: `createRoot().render()` and `hydrateRoot().render()` now detect when they are called again on an already-mounted (or hydrated) root and **hot-swap** the component function on the existing `ComponentInstance` instead of unmounting and remounting the tree. Because Sinwan stores hook state in slots on the instance, this preserves state across HMR edits without any compiler plugin (unlike React Fast Refresh / `solid-refresh`, which require a Babel transform). Works for both **client-only (`createRoot`)** and **SSR-hydrated (`hydrateRoot`)** apps. Preserved across an edit:
  - React-compatible hooks — `useState`, `useReducer`, `useRef`, `useMemo`, `useCallback` (all backed by `hook_slots` via `useSlot`).
  - Native Sinwan signals created inside a component — `signal()` now auto-registers on the current `ComponentInstance` (`signal_slots`) so its value survives a hot-swap. Module-level signals are preserved by the bundler's HMR data, as before.
  - State of **nested child components**, matched by position in the component tree and re-attached before each child's setup re-runs.
  - Effects (`useEffect`) and lifecycle hooks (`onMounted` / `onUnmounted`) are correctly cleaned up and re-registered against the new code.
- **`AppInstance._instance`**: `mount()` and `hydrate()` now expose the root `ComponentInstance` on the returned `AppInstance` (internal field) so the React `createRoot` / `hydrateRoot` adapters can drive the hot-swap.
- **Per-Component HMR Boundaries (`vite-plugin-sinwan`)**: The Vite plugin now injects a self-accepting Fast Refresh footer into every component module in the dev server (`fastRefresh` option, default `true`). Each component file becomes its **own** HMR boundary, so Vite reports the actual edited file (`hmr update /src/Foo.tsx`) instead of falling back to the entry — and editing the entry no longer full-reloads the page. A new dev-only **component registry** (`src/hmr/component-registry.ts`) maps each pre-edit component function to its latest hot-swapped version via a `WeakMap` chain; `renderComponentToDOM` resolves to the latest version, so even though an unedited parent still holds the old function through a stale ESM import binding, the freshest code runs. On edit, the injected footer records `oldExport → newExport` (`$$sinwanReplace`) and re-renders every mounted root (`$$sinwanRefresh`), preserving state through the same slot mechanism. Detection is conservative (top-level exports whose name starts with an uppercase letter); the runtime ignores anything not used as a component. Active only in `vite serve`; production builds are never touched. Works without `@vitejs/plugin-react` (which must stay disabled).

  **Production safety**: the entire Fast Refresh path is gated behind the `__DEV__` define and is **dead-code-eliminated from production bundles** (verified: `*.production.min.js` contains none of the hot-swap or `signal_slots` code). In production, `render()` keeps its original unmount + remount behaviour, and `signal()` compiles to `new SignalImpl(initial)` with zero added overhead.

  **SSR safety**: `createRoot` is client-only (`assertClient` throws on the server), and the renderer hook + signal-slot logic are dev-only. SSR string, streaming, and hydration output are unaffected.

  **Bundler wiring** (no library code required from users, only entry/dev-server setup): under **Bun**, remove `react`/`react-dom` from dependencies so Bun does not inject React Fast Refresh (which cannot drive Sinwan components and would otherwise swallow the update), and call `import.meta.hot.accept()` in the entry; under **Vite**, add the `vite-plugin-sinwan` plugin — it injects per-component HMR boundaries automatically, so no manual `import.meta.hot.accept` is needed for component files (the only thing left to the app is to self-accept the **entry** with `import.meta.hot.accept()`, since the entry has no importer and would otherwise full-reload). React Fast Refresh must not be active, as it owns the HMR boundary for `.tsx` files.

  **Known limitations** (honest scope — narrower than React Fast Refresh's signature-based refresh):
  - Child state is matched by **tree position**, so conditionally adding/removing or reordering components between edits can misalign preserved state for the affected subtree.
  - There is **no hook-signature detection**; changing the number or order of hooks in a component between edits can misalign slots. Any error thrown during a hot-swap falls back to a full remount.
  - Async (Promise-returning) root components are not special-cased in the hot-swap path and fall back to a full remount.
  - `computed()` declared inside a component is intentionally re-created on hot-swap (it re-derives from the preserved signals).

### Fixed

- **Fast Refresh `useState` + `signal()` State Cross-Wiring**: Fixed a hot-swap bug where a component mixing `useState` (or any hook backed by `useSignalSlot` — `useReducer`, `useOptimistic`, `useDeferredValue`, `useSyncExternalStore`, `useTransition`, `useActionState`) with a native `signal()` could end up sharing a single underlying signal after an HMR edit — mutating one changed the other. Hook-internal signals were leaking into the user-land `signal_slots`; because the hook slot's init runs only on the first render (not on hot-swap reuse), the signal cursor drifted and a user `signal()` was re-bound onto a `useState` signal. `useSignalSlot` now creates its signal via `withoutSignalSlotRegistration(...)` so hook-internal signals are preserved through `hook_slots` only and never pollute `signal_slots`. Only manifested when **mixing** `useState` with `signal()` (pure `useState`+`useState` or `signal()`+`signal()` were unaffected), in both Bun and Vite.
- **Fragment Rendering in `renderer.ts`**: JSX Fragments (`tag === ""`) were falling through to the intrinsic element path in `renderElement`, producing escaped HTML like `&lt;&gt;...&lt;/&gt;`. Added an explicit fragment check to `renderElement` in `renderer.ts` so fragments render their children directly without a wrapper, matching the behavior of the streaming (`stream.ts`) and hydratable (`hydration-markers.ts`) renderers.
- **`<Index>` Hydration Granular Updates**: Fixed hydrated `<Index>` re-executing its children callback and re-mounting every item whenever the source array changed. The hydration walker (`walk.ts`) now creates a per-position `Signal<T>` for each item and, on update, writes only the changed signals (`records[i].item.value = newList[i]`) — matching the client-side `renderIndexBlock`. Adding or removing items now only mounts/unmounts the affected rows.
- **`<Show>` / `<Dynamic>` Hydration Re-render Guard**: Fixed hydrated `<Show>` (and `<Dynamic>`) destroying and recreating their entire subtree whenever an effect re-ran, even if the resolved value was unchanged. For example, a `<Show when={computed(() => items.length > 0)}>` wrapping a list would nuke the list on every item edit. `makeReactiveBlock` now accepts a comparison getter and skips re-rendering when the value (`when` / component `tag`) is unchanged via `Object.is`, mirroring the existing `renderShowBlock` / `renderDynamicBlock` optimizations.
- **`<For>` Hydration Keyed Reconciliation**: Fixed hydrated `<For>` performing a full list destroy/recreate on any array change. `renderForBlock` now accepts an optional hydration seed (`ForHydrationSeed`) so the hydration walker can adopt the server-rendered DOM into keyed records and reuse the exact same keyed reconciler as the client renderer — reusing unchanged rows by key and re-rendering only changed/added/removed rows.
- **`<For>` Single-Item Update Ordering**: Fixed the `renderForBlock` single-item fast path re-inserting a re-rendered row at the block end anchor, which moved any non-last edited row to the end of the list (e.g. `Abc` became `bcA`). The replacement is now inserted at the row's original DOM position. Affected both client-side and hydrated `<For>`.
- **`<For>` Single-Item Update Missing `onMounted`**: Fixed the `renderForBlock` single-item fast path firing only updated hooks, so a newly-created row component never fired `onMounted`. It now calls `fireMountedAndQueueUpdated`, consistent with the initial-render and full-diff paths.

---

## [1.2.4] — SSR Hydration & Streaming Renderer Fixes

Sinwan 1.2.4 fixes critical race conditions in the SSR hydration renderer and hardens the streaming renderer with missing element type support and proper component root propagation.

### Added

- **React Type Export**: Added new `sinwan/react-type` export that provides React-compatible types from the `_types` directory. Includes type definitions for ReactNode, ReactElement, Ref, ComponentType, Key, and other core React types authored from scratch without React imports. _(Note: consolidated into `sinwan/react` in 1.2.5)_

### Fixed

- **Hydration Race Conditions**: Fixed race conditions on mutable context indices (`textIndex`, `eventIndex`, `componentIndex`) in `renderForElementH`, `renderIndexElementH`, and `renderVirtualElementH` by replacing `Promise.all` with sequential for loops. Concurrent mutations during async component rendering now correctly preserve index ordering for client-side hydration.
- **Fragment Component Root Propagation**: Fixed Fragment blocks in `renderElementH` (hydration-markers.ts) and `streamHydratableElement` (stream.ts) to propagate `isComponentRoot` to the first intrinsic child. Components returning Fragments as root now correctly receive `data-sinwan-id` markers on their first child element.
- **Streaming Component Root Marking**: Fixed `streamHydratableComponent` being called with `isComponentRoot=false` from `streamHydratableElement`. Functional components now correctly receive `data-sinwan-id` markers on their root elements in the streaming renderer.
- **Missing Streaming Element Handlers**: Added missing `isSuspenseElement`, `isActivityElement`, and `isViewTransitionElement` handlers to `streamHydratableElement`. These control flow components now render correctly in hydratable streaming mode with proper `isComponentRoot` propagation.
- **Dead Code Removal**: Removed unused `originalRenderIntrinsic` variable and its comment from `renderer.ts`, a remnant from an incomplete refactoring.
- **React State Getter Hydration**: Fixed client-side hydration not recognizing React-compatible state getters (from `useState`/`useReducer` ...) in text content and attributes. The hydration walker now checks for `STATE_GETTER_MARKER` and uses the underlying signal reference for proper reactivity. This ensures that components using React-style hooks remain interactive after SSR hydration.
- **`<Key>` Component Dynamic Swap**: Fixed `<Key>` destroying and recreating its entire subtree on every key change, which caused loss of event listeners, React hook state, internal signals, and inconsistent lifecycle ordering. The renderer and hydration walker now cache component instances per key using `softHideMountedTree` / `softShowMountedTree` (same preservation model as `<Activity>`). Swapping back to a previously seen key restores the original DOM, effects, hooks, and event bindings without remounting.
- **`useFetch` SSR Auto-Fetch Guard**: Fixed `useFetch` with `immediate: true` (the default) auto-executing `fetch()` during SSR. Because server rendering is async, the request could resolve before the render completed, causing the server to emit populated data (`<ul>`) while the client hydrated with `data = null` and expected the fallback (`"Loading..."`). `useFetch` now forces `immediate: false` when `typeof window === "undefined"`.
- **SSR Context Establishment in Hydratable Renderer**: Fixed `renderToHydratableString` and `renderNodeToHydratableString` not establishing an SSR context during rendering. Hooks like `useFetch` that rely on `getSSRContext()` to detect server-side rendering now work correctly because the renderer sets `setSSRContext(createSSRContext())` before calling the component.
- **Router Hydration Loading Flash**: Fixed `RouterOutlet` setting `isLoading = true` on its initial client effect run during hydration, which caused it to render its loading fallback instead of the already-server-rendered route content. Added an `isFirstRun` flag so the loading state is only shown for subsequent client-side navigations.
- **Lazy Component SSR/Client Mismatch**: Fixed eager vs. lazy route loading divergence between server and client in the test app. The server eagerly loaded route components while the client used `lazy()`, causing the hydration walker to encounter a different component tree. Routes are now eagerly loaded on both sides for consistent initial trees.
- **`useFetch` SSR Promise Race Condition**: Fixed `useFetch` removing its pending promise from `ssrCtx.pendingFetches` via `.finally()` before `renderToHydratableString` could check the set size. This prevented the two-pass SSR from running, leaving the HTML stuck in the loading state.
- **`useFetch` Relative URL Failure on Server**: Fixed server-side `fetch()` failing with `"URL is invalid"` for relative URLs like `/api/dbs`. Added `baseUrl` support to `SSRContext` and `renderToHydratableString` so `useFetch` can resolve relative URLs during SSR.
- **Signal/Computed Brands Unrecognized Across Bundles**: Fixed `isSignal()` and `isComputed()` returning `false` for signals created in the built package but checked in source files. Changed `SIGNAL_BRAND` and `COMPUTED_BRAND` from `Symbol()` to `Symbol.for()` so they are global and consistent across bundle boundaries. This caused `<Show>` to treat signal objects as always-truthy instead of reading `.value`.

---

## [1.2.3] — TypeScript Type Fixes & Event Module

### Added

- **Event Module**: Added new event bus module with type-safe event communication, lifecycle integration, and SSR safety. Includes `SinwanEventBus`, `globalEventBus`, `useEvent`, `useEventNamespace`, `useEventOnce`, and SSR context utilities.

### Fixed

- **TypeScript Type Mismatch**: Fixed `SinwanNode | SinwanSlots` not being assignable to `SinwanNode` in JSX. Updated `HTMLAttributes.children` type to accept `SinwanNode | SinwanSlots`, aligning JSX types with the `SinwanComponent` interface that already supports named slots.

---

## [1.2.2] — Virtual Component Hydration Hardening

Sinwan 1.2.2 production-hardens the `<Virtual>` component hydration with critical bug fixes for memory leaks, type safety, scroll reactivity, and registry persistence.

### Fixed

- **Effect Leak**: Fixed scroll effect dispose function being discarded. The dispose fn is now stored and registered in `mounted.eventCleanups` alongside the scroll listener cleanup, ensuring proper teardown on unmount.
- **Unsafe Cast on Registry Seed**: Added type guards before casting hydrated nodes to `MountedElement` during initial keyMap population, preventing runtime errors when hydrateNode returns non-element nodes.
- **Unsafe Cast on New Item Mount**: Added type guards after `renderElementToDOM` to safely cast to `MountedElement` before accessing the wrapper element, preventing crashes when new items are created during scroll.
- **Position Not Patched on Reuse**: Changed keyMap value type to `VirtualEntry` interface storing `mounted`, `wrapperEl`, and `currentIndex`. Items now correctly update their `style.top` position when their index shifts during reuse.
- **Stale List Capture**: Fixed scroll effect closing over frozen `list` from hydration time. The effect now re-reads `props.each` on each tick via `readReactive()`, properly handling signal-based list updates.
- **Extract Shared resolveRange**: Extracted duplicated range calculation logic into a shared `resolveRange(scrollTop, length)` function, eliminating code duplication between initial hydration and scroll effect.
- **Passive Scroll Listener**: Added `{ passive: true }` to scroll event listener for improved scroll performance.
- **RenderElementToDOM Usage**: Replaced `renderNodeToDOM` with direct `renderElementToDOM` call for new item creation inside the scroll effect, matching the expected SinwanElement input type.
- **Registry Persistence**: Fixed reused entries vanishing from keyMap after first scroll tick. Reused entries are now added to `newKeyMap` during the reuse branch, ensuring they persist across scroll updates.
- **Dynamic List Length Support**: Fixed `resolveRange` closing over stale `list.length`. The function now accepts a `length` parameter, allowing proper range calculation when the list grows dynamically via signal updates.
- **Code Quality**: Changed `let remaining` to `const remaining` in `resolveRange` since the value is never reassigned after initialization.

---

## [1.2.1] — Computed Tracking Fix

Fixed an issue where computed dependencies were not being tracked correctly in certain scenarios, particularly within loops.

**Optimization & Bugfix:**  
Prevent duplicate dependency tracking within the same run. Previously, tracking the same dependency multiple times (such as inside a loop) could lead to issues where, if the loop ran fewer times on subsequent executions, `cleanupDeps()` would completely unsubscribe from a dependency.

```typescript
for (let i = 0; i < effect._depsLength; i++) {
  if (effect.deps[i] === dep) {
    return; // Already tracked, avoid duplicate
  }
}
```

## [1.2.0] — React Integration, Async Suspense & Data Fetching

Sinwan 1.2.0 introduces a full React compatibility layer, virtualized list rendering, data-fetching hooks, and major SSR/hydration improvements for async components.

### Added

- **React Integration Layer**: Complete React API compatibility via `sinwan/react` (`createRoot`, `hydrateRoot`, `useState`, `useEffect`, `useContext`, `useMemo`, `useCallback`, `Suspense`, `memo`, `createPortal`, `flushSync`, `StrictMode`, `Activity`, `ViewTransition`, `useActionState`, `useDeferredValue`, `useImperativeHandle`, `useInsertionEffect`, `useLayoutEffect`, `useSyncExternalStore`, `useTitle`, `useFormStatus`, `useOptimistic`, `Resource Hints`, `prerender`, `renderToString`, `renderToStaticMarkup`, `renderToReadableStream`, `resume`, `resumeAndPrerender`).
- **`<Virtual>` Component**: Virtualized list rendering with windowing support for high-performance long lists.
- **`useFetch` Hook**: Reactive data fetching with automatic JSON/text parsing, HTTP methods, error handling, abort/timeout support, and refetch behavior.
- **`createFetch` Factory**: Configurable fetch instance with `baseUrl`, default options merging, and callback chaining.
- **Bun Plugin & Tree-shaking**: `sinwan()` unified Vite/Rollup plugin with JSX transform, automatic import source, and dead-code elimination for unused exports.
- **`<ErrorBoundary>` Hydration**: Full client hydration support for error boundaries with proper lifecycle recovery.
- **SSR Shell Rendering**: New `renderShell()` and `streamShell()` APIs for streaming HTML shell generation with configurable scripts and stylesheets (`ShellOptions`, `ShellScript`, `ShellStylesheet`).
- **`<Suspense>` Async Component Caching**: `asyncComponentResults` cache inside Suspense boundaries prevents re-execution of resolved async components during hydration and re-renders.
- **`trackPromise` Mechanism**: Promise state tracking (`pending` / `fulfilled` / `rejected`) integrated with `getActiveSuspenseBoundary()` for deterministic async rendering.
- **`on()` Reactive Helper**: Explicit dependency tracking for `effect()` and `computed()` bodies with single or array deps, value change callbacks, and optional deferred initial run.
- **`observable()` Interop**: Converts a reactive getter into an Observable-compatible object (`subscribe()`, `[Symbol.observable]`) for seamless integration with RxJS and other Observable libraries.
- **Reactive Store (`createStore`)**: Fine-grained immutable reactive store with proxy-based reads, typed path-based setters (`setStore('path', 'to', 'key', value)`), and partial merge / function updater support.
- **`createMutable()` / `modifyMutable()`**: Mutable reactive store proxy allowing direct property assignment with automatic fine-grained change tracking.
- **Store Modifiers**: `produce()` (immer-like draft mutations) and `reconcile()` (deep diff merge) for advanced store transformations.
- **`unwrap()`**: Extract the raw underlying value from any store proxy, bypassing reactivity.

### Changed

- SSR route handlers now support simulated async delays for realistic server-side data fetching in test apps.
- Build pipeline migrated to Bun with dual ESM/CJS development and production bundles.
- Documentation v1 expanded with `useFetch` API reference, migration guides, and React integration docs.

### Fixed

- **Virtual Component DOM Reordering**: Fixed incorrect node ordering when virtualized items are inserted, removed, or reordered.
- **Component Unmounting Optimizations**: Reduced overhead during rapid mount/unmount cycles with streamlined cleanup.
- **For/Index Closure Captures**: Fixed stale closures in reactive list rendering when item accessors are used inside nested callbacks.

### Internal

- Added comprehensive test suite for `useFetch` and `createFetch` (343+ lines).
- Added regression tests for async component lifecycle hooks firing on updates.
- Total tests expanded significantly with React integration and Virtual component coverage.

---

## [1.1.2] — Renderer Hardening & Portal Stability

Sinwan 1.1.2 focuses on hardening the client renderer for high-frequency churn scenarios, improving style normalization, and ensuring deterministic Portal reordering.

### Added

- **Portal Reordering Support**: Portals now track their relative position in the source tree and re-synchronize their content order in the target element when moved (e.g., inside a `<For>` loop).
- **Style Normalization**: Introduced a recursive `normalizeStyle` helper that robustly handles arrays of styles, nested objects, and string-style rules, ensuring deterministic property application.

### Fixed

- **Component Context Persistence**: Fixed a bug where child components rendered within reactive blocks (`<Show>`, `<For>`, etc.) could lose their parent component instance during updates, causing lifecycle hooks like `onMounted` to be skipped.
- **Instance Memory Leaks**: Hardened `fireUnmountedHooks` to proactively remove unmounted instances from their parents, preventing infinite growth of the component tree during rapid mount/unmount cycles.
- **Lifecycle Disposal**: Guaranteed that all reactive effects owned by a component are disposed of on unmount, even if the component was unmounted before its initial mount lifecycle completed.
- **Show Component Logic**: Corrected an issue where the `when` prop in `<Show>` blocks was occasionally resolved as a function instead of its underlying reactive value.

---

## [1.1.1] — Reactivity Hardening & Dynamic Content

Sinwan 1.1.1 hardens the reactivity system with a unified normalization layer and adds support for dynamic reactive nodes that can resolve to complex JSX structures.

### Added

- **Unified Normalization Layer**: Introduced `isReactive` and `resolve` helpers to handle Signals, Computeds, and Functional Getters consistently across the renderer and control flow components.
- **Dynamic Reactive Nodes**: Reactive getters `{() => ...}` can now return any `SinwanNode` (Elements, Fragments, Arrays), enabling flexible in-place JSX swapping without explicit `<Show>` wrappers.

### Fixed

- **Functional Getter Consistency**: Fixed an issue where functional getters were treated as static text, causing them to render as `[object Object]` when returning JSX elements.
- **Control Flow Reactivity**: Fixed a bug in `<Show>`, `<Switch>`, and `<Match>` where functional getters in the `when` prop were not correctly tracked, preventing reactive updates.
- **TypeScript Definitions**: Updated `Reactive<T>` and `SinwanNode` to officially support function getters.

---

## [1.1.0] — Reactive helper expansion

Sinwan 1.1.0 expands the built-in helper set for production UI control flow, stable list rendering, dynamic structure, visibility toggles, and portals.

### Added

- `<For fallback={...}>` for built-in empty-state rendering.
- `<Switch>` and `<Match>` for first-match multi-branch conditionals.
- `<Index>` for index-stable list rendering with per-index item accessors.
- `<Key>` for remounting a subtree when a reactive key changes.
- `<Dynamic>` for reactive intrinsic tag or component selection.
- `<Visible>` for CSS `display` toggling without unmounting children.
- `<Portal>` for rendering children into another DOM target and cleaning them up with the owner tree.

### Changed

- Documentation now recommends `<For fallback={...}>` for reactive list empty states.
- `onUpdated` documentation now covers all renderer-owned built-in helper updates.

### Internal

- Added regression coverage for every new helper, including lifecycle cleanup and portal unmount cleanup.

---

## [1.0.0] — Initial stable release

Sinwan 1.0.0 is the first stable public release. It includes the original v1 runtime, the JSX type/runtime fixes, and the feature set that was previously listed as upcoming work.

### Added

- **Reactive control flow**: public `<Show>` and `<For>` helpers exported from `sinwan/component`.
  - `<Show>` swaps between truthy content and fallback content reactively.
  - `<For>` renders signal-backed arrays with keyed insert, remove, reorder, cleanup, and same-key item replacement semantics.
- **Public refs**: JSX `ref` supports callback refs and object refs, sets them after mount, and clears them on unmount.
- **Namespace-aware rendering**: SVG and MathML trees use `createElementNS`; SVG `foreignObject` switches descendants back to HTML.
- **Pluggable DOM operations**: `domOps`, `setDOMOps()`, and `resetDOMOps()` are exported from `sinwan/renderer`.
- **Hydration-aware streaming SSR**: `streamHydratablePage()` and `streamHydratableNode()` stream the same marker protocol used by `renderToHydratableString()`.
- **Reactivity**: `signal`, `computed`, `effect`, `batch`, `nextTick`, type guards `isSignal`/`isComputed`, and the microtask scheduler.
- **Component model**: `cc` (alias for `cc`), component instances, parent/child trees, and JSX-declared component ownership.
- **Lifecycle**: `onMounted`, `onUnmounted`, `onUpdated`, `onError`, and `getCurrentInstance`.
- **Provide / inject**: prototype-chained dependency injection and typed `InjectionKey<T>` symbols.
- **JSX runtime**: `sinwan/jsx-runtime`, `sinwan/jsx-dev-runtime`, `Fragment`, `raw`, `safeHtml`, and `HtmlEscapedString`.
- **Client renderer**: `mount`, `render`, `unmountNode`, reactive text, reactive attributes, direct event binding, and lifecycle cleanup.
- **Server renderer**: `renderToString`, `streamPage`, page registry APIs, and `isSlots`.
- **Hydration**: `hydrate`, `renderToHydratableString`, and `renderNodeToHydratableString` with component, text, and event markers.
- **Packaging**: dual ESM / CJS builds, development and production bundles, declaration files, conditional exports, and React-style JSX entrypoints.
- **Documentation v1**: guides, API reference, runtime support, recipes, troubleshooting, and changelog.

### Changed

- **`SinwanNode` widened** to include `Signal<unknown>` and `Computed<unknown>`, matching renderer behavior.
- **JSX intrinsic attributes** now type reactive values, typed camelCase event handlers, `class` / `className`, style objects, `data-*`, `aria-*`, `key`, and `ref`.
- **`inject()` overloads** infer the value type from `InjectionKey<T>` with or without a default value.
- **`onUpdated` semantics tightened**: renderer-created reactive text, reactive attributes, `<Show>`, and `<For>` queue the owning component’s hooks after DOM updates, deduped per scheduler flush and skipped for initial render.
- **SSR renderers** resolve reactive top-level values and reactive attributes consistently in string and stream modes.

### Fixed

- JSX runtime no longer invokes function components eagerly during element construction. Components are passed through as tags so the renderer, server renderer, and hydrator own instance creation, lifecycle, provide/inject scope, and parent/child relationships.
- Lifecycle callbacks run with their owning component instance active, so synchronous cleanup registration such as `onMounted(() => onUnmounted(cleanup))` targets the same component.
- Importing `sinwan` exposes the global JSX intrinsic element map, preventing TS7026 editor errors when an IDE misses `jsxImportSource`.

### Internal

- Added 1.0.0 regression coverage for control flow, refs, namespaces, pluggable `domOps`, `onUpdated`, hydratable streaming, and release metadata.
- Build pipeline: `tsc` for declarations and Bun.build for ESM/CJS development and production bundles.
- Total tests: **245 pass / 0 fail**.
