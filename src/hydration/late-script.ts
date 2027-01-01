/**
 * SinwanJS Hydration — the script of late parts.
 *
 * The server writes it into the document, once, when a `<Suspense>` is not
 * ready (`late` option of the streams). It runs before anything else is
 * loaded, puts each part in its place when it arrives, and hands the part to
 * hydration when the page runs already (`late.ts`).
 */

import { HEAD_ELEMENT_ATTR } from "../common/element-markers.ts";

/** On the `<template>` of a late part: its ID. */
export const LATE_TEMPLATE_ATTR = "data-sinwan-late";
/** On the JSON script of a late part: its ID. */
export const LATE_DATA_ATTR = "data-sinwan-late-data";
/** On the foreign element (`<svg>`, `<math>`) that is only there so the parser reads the part in its namespace. */
export const LATE_WRAPPER_ATTR = "data-sinwan-in";
/** On the script itself: how many ms the browser waits for the next part before it goes on alone. */
export const LATE_LIMIT_ATTR = "data-sinwan-limit";
/** The event a late redirect sends before the page is left; its `detail.to` is the address. */
export const LATE_REDIRECT_EVENT = "sinwan:redirect";

/**
 * Whether a late part may send the visitor to `address`: a path of the same
 * site, or a full `http` or `https` address. The script checks it once more.
 */
export function isLateRedirect(address: string): boolean {
  if (!/^(?:\/|https?:\/\/)/i.test(address)) return false;
  const here = "http://sinwan.invalid";
  const url = URL.parse(address, here);
  return url !== null && (address[0] !== "/" || url.origin === here);
}

/**
 * The script. It never changes with the page, so a Content Security Policy can
 * allow it by its hash. Its store (`Symbol.for("sinwan.late")`) is what
 * `late.ts` describes. A broken connection sends no event in most browsers, so
 * it also stops waiting by itself.
 *
 * It imports the async module scripts that stand after it. WebKit (Safari)
 * keeps back an async script that arrives before the first paint, from its
 * cache for example, until the document ends: after the last part. An import
 * runs at once, and the browser runs a module only once.
 *
 * WebKit also paints nothing of a loading page before it has some 200
 * characters of text, and a page of grey boxes has none. So the script adds
 * invisible text until the first paint.
 */
export const LATE_SCRIPT = `(()=>{
const d=document,me=d.currentScript,ms=+me.getAttribute("${LATE_LIMIT_ATTR}"),s=window[Symbol.for("sinwan.late")]={wait:new Map,data:{},over:false,put};
let timer;
const ink=d.createElement("div");
const each=f=>{const w=d.createTreeWalker(d,128);let n;while(n=w.nextNode())if(f(n))return n};
const find=id=>each(n=>n.data=="sinwan-l:"+id);
function put(o,c){
const id=o.data.slice(9),on=d.activeElement;let n,had;
while((n=c.firstChild)&&n.nodeType==1&&n.hasAttribute("${HEAD_ELEMENT_ATTR}"))n.localName=="title"?d.head.prepend(n):d.head.append(n);
if(n&&n.nodeType==1&&n.hasAttribute("${LATE_WRAPPER_ATTR}"))c.replaceChildren(...n.childNodes);
const to=[...c.querySelectorAll("a[href],button,input,select,textarea,[tabindex]")];
while((n=o.nextSibling)&&n.data!="/sinwan-l:"+id){had=had||n.contains(on);n.remove()}
o.data="sinwan-lr:"+id;o.after(c);
had&&to.some(e=>(e.focus(),d.activeElement==e))
}
function go(to){
const u=new URL(to,location.href);
if(to[0]=="/"?u.origin==location.origin:/^https?:$/.test(u.protocol))d.dispatchEvent(new CustomEvent("${LATE_REDIRECT_EVENT}",{cancelable:true,detail:{to}}))&&location.replace(u.href)
}
function got(e){
const m=/^sinwan-late(-x|-go|):(.*)$/.exec(e.data);if(!m)return;
const id=m[2],o=find(id),w=s.wait.get(id);let n=e.previousSibling,j={},c;
if(m[1]!="-x"&&n.localName=="script"){j=JSON.parse(n.textContent);const p=n.previousSibling;n.remove();n=p}
if(!m[1]){c=n.content;n.remove()}
e.remove();arm();
if(!o)return;
if(m[1]=="-go")return go(j.redirect);
Object.assign(s.data,j.lateData);
s.wait.delete(id);
w?w(c):c?put(o,c):o.data="sinwan-lx:"+id
}
const run=n=>n.localName=="script"&&n.type=="module"&&n.async&&n.src&&import(n.src).catch(()=>{});
const all=r=>r.forEach(r=>r.addedNodes.forEach(n=>n.nodeType==8?got(n):run(n)));
const b=new MutationObserver(all);
function end(){
if(s.over)return;
all(b.takeRecords());b.disconnect();clearTimeout(timer);ink.remove();s.over=true;
const w=[...s.wait.values()];s.wait.clear();w.forEach(f=>f());
each(n=>{if(n.data.startsWith("sinwan-l:"))n.data="sinwan-lx:"+n.data.slice(9)})
}
function arm(){clearTimeout(timer);if(ms)timer=setTimeout(end,ms)}
b.observe(me.parentNode,{childList:true});arm();
d.addEventListener("DOMContentLoaded",end);
ink.setAttribute("aria-hidden","true");ink.style.cssText="position:absolute;width:0;height:0;overflow:hidden";ink.textContent="\\u200b".repeat(400);
me.after(ink);requestAnimationFrame(()=>ink.remove())
})()`;

/** The hash of the script, for the `script-src` of a Content Security Policy. */
export const LATE_SCRIPT_HASH = "sha256-BL3wKtZ7XRotw7P27X00aaPfgMkvXQcWrVs4bf/7TSw=";
