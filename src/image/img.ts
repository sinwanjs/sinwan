/**
 * `<Img>` — an `<img>` with Bun-native optimization behind it.
 *
 * - Static sources (`src="./hero.jpg"` or an imported image file) are
 *   rewritten by the Sinwan compiler and optimized by bun-plugin-sinwan at
 *   build time into hashed WebP/AVIF/JPEG/PNG files with a ready `srcset`.
 * - Runtime sources (`src={url}`) get a `srcset` from the loader, pointing at
 *   the on-demand handler (`createImageHandler` from `sinwan-compiler/image`).
 *
 * Bun only: compiling `<Img>` for Vite or another host fails with a clear
 * error. This component itself is plain DOM and adds no runtime dependency.
 */
import type { SinwanElement } from "../types.ts";
import { computed } from "../reactivity/computed.ts";
import { resolve, signal } from "../reactivity/index.ts";
import { HEAD_ELEMENT_PROP } from "../common/element-markers.ts";
import { getImageProps, type ResolvedImgProps } from "./props.ts";
import type { ImgAttributes, ImgProps } from "./types.ts";

/** `<Img>` props that are consumed rather than passed to the `<img>`. */
const OWN_PROPS = new Set<string>([
  "src",
  "alt",
  "width",
  "height",
  "quality",
  "format",
  "fit",
  "aspectRatio",
  "sizes",
  "densities",
  "placeholder",
  "blurDataURL",
  "priority",
  "loading",
  "decoding",
  "fetchPriority",
  "fill",
  "unoptimized",
  "loader",
  "style",
  "crossOrigin",
  "referrerPolicy",
  "onload",
  "ref",
]);

/** Call the element's own `ref` (a callback or a `{ current }` object). */
function callRef(userRef: unknown, el: Element | null): void {
  if (typeof userRef === "function") userRef(el);
  else if (userRef && typeof userRef === "object" && "current" in userRef) {
    Reflect.set(userRef, "current", el);
  }
}

/** A ref that keeps its element in `document.head` while mounted (browser only). */
function moveToHead(): (el: Element | null) => void {
  let current: Element | null = null;
  return (el) => {
    if (el) {
      current = el;
      if (el.parentNode !== document.head) document.head.appendChild(el);
    } else {
      current?.remove();
      current = null;
    }
  };
}

/** Whether an `<img>` has already loaded (before its `onload` handler was attached, when hydrating). */
function hasLoaded(el: Element): boolean {
  return Reflect.get(el, "complete") === true && Number(Reflect.get(el, "naturalWidth")) > 0;
}

function isDev(): boolean {
  return typeof __DEV__ !== "undefined" && __DEV__ === true;
}

/** Reads the data props (reactive values resolved); handlers and the loader are kept as given. */
function readProps(props: ImgProps): ResolvedImgProps {
  return {
    src: resolve(props.src),
    alt: resolve(props.alt),
    width: resolve(props.width),
    height: resolve(props.height),
    style: resolve(props.style),
    quality: props.quality,
    format: props.format,
    fit: props.fit,
    aspectRatio: props.aspectRatio,
    sizes: props.sizes,
    densities: props.densities,
    placeholder: props.placeholder,
    blurDataURL: props.blurDataURL,
    priority: props.priority,
    loading: props.loading,
    decoding: props.decoding,
    fetchPriority: props.fetchPriority,
    fill: props.fill,
    unoptimized: props.unoptimized,
    loader: props.loader,
  };
}

/**
 * Renders an optimized image. See {@link ImgProps} for every option.
 *
 * @example
 * ```tsx
 * import { Img } from "sinwan/image";
 *
 * <Img src="./hero.jpg" alt="Our shop" width={1200} height={800} priority placeholder="blur" />
 * <Img src="/photos/team.jpg" alt="" sizes="(min-width: 1024px) 50vw, 100vw" />
 * <Img src={product.photoUrl} alt={product.name} width={160} height={160} />
 * ```
 */
export function Img(props: ImgProps): SinwanElement {
  const dev = isDev();
  const attributes = computed(() => getImageProps(readProps(props), dev));
  // The same attributes without the blur: used once the current image has loaded.
  const unblurred = computed(() => getImageProps({ ...readProps(props), placeholder: "empty" }));
  // The `src` that finished loading; a new `src` shows the blur again until it loads.
  const loadedSrc = signal<string | null>(null);
  const showsImage = computed(() => loadedSrc.value !== null && loadedSrc.value === attributes.value.src);
  const attribute = <K extends keyof ImgAttributes>(key: K) =>
    computed(() => (key === "style" && showsImage.value ? unblurred.value.style : attributes.value[key]));

  const passthrough: Record<string, unknown> = {};
  for (const key of Object.keys(props)) {
    if (!OWN_PROPS.has(key)) passthrough[key] = Reflect.get(props, key);
  }
  const userOnload = props.onload;
  const userRef: unknown = props.ref;
  // Drop the blur once the real image is painted (it would show through transparent pixels).
  const onload = (event: Event) => {
    loadedSrc.value = attributes.value.src;
    userOnload?.(event);
  };
  // An image that loaded before hydration attached `onload` drops its blur here.
  const ref = (el: Element | null) => {
    callRef(userRef, el);
    if (el && hasLoaded(el)) loadedSrc.value = attributes.value.src;
  };

  const img: SinwanElement = {
    tag: "img",
    // Order matters: `loading`, `sizes` and `srcset` must be set before `src`.
    props: {
      loading: attribute("loading"),
      decoding: attribute("decoding"),
      fetchpriority: attribute("fetchpriority"),
      sizes: attribute("sizes"),
      srcset: attribute("srcset"),
      src: attribute("src"),
      alt: attribute("alt"),
      width: attribute("width"),
      height: attribute("height"),
      style: attribute("style"),
      crossorigin: props.crossOrigin,
      referrerpolicy: props.referrerPolicy,
      ...passthrough,
      ref,
      onload,
    },
    children: [],
  };
  if (!props.priority) return img;

  // `priority`: a preload link before the image, in the server HTML too. It is
  // a head element: `renderShell` (and `hoistHead`) write it into <head>, and
  // hydration finds it there.
  const preloadLink: SinwanElement = {
    tag: "link",
    props: {
      rel: "preload",
      as: "image",
      href: attribute("src"),
      imagesrcset: attribute("srcset"),
      imagesizes: attribute("sizes"),
      fetchpriority: "high",
      crossorigin: props.crossOrigin,
      [HEAD_ELEMENT_PROP]: true,
      // In the browser it lives in <head> while the image is mounted.
      ref: moveToHead(),
    },
    children: [],
  };
  return { tag: "", props: {}, children: [preloadLink, img] };
}
