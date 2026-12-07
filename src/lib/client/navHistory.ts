/** In-app navigation stack and scroll snapshots, kept in sessionStorage so a back or gesture can restore the last place. */

const STACK_KEY = "sc.navStack";
const SCROLL_PREFIX = "sc.scroll:";

export type ScrollShot = { winX: number; winY: number; els: { key: string; top: number; left: number }[] };

export function here(): string {
  if (typeof location === "undefined") return "";
  return `${location.pathname}${location.search}`;
}

function readStack(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(STACK_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeStack(s: string[]) {
  try { sessionStorage.setItem(STACK_KEY, JSON.stringify(s.slice(-80))); } catch { /* private mode */ }
}

/** Record this visit. Going back to a URL already on the stack trims it so "can go back" stays accurate. */
export function recordVisit(url: string) {
  if (!url) return;
  const stack = readStack();
  const i = stack.lastIndexOf(url);
  if (i >= 0 && i < stack.length - 1) { writeStack(stack.slice(0, i + 1)); return; }
  if (stack[stack.length - 1] !== url) writeStack([...stack, url]);
}

/** True when this tab has already opened at least one earlier in-app page we can return to. */
export function canGoBack(): boolean {
  return readStack().length >= 2;
}

/** Only same-origin relative paths. Rejects protocol-relative and absolute URLs so back never leaves the site. */
export function safeFallback(href: string): string {
  const s = (href ?? "").trim();
  if (!s.startsWith("/") || s.startsWith("//") || s.includes("\\")) return "/";
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return "/";
  return s;
}

export function scrollKey(url: string) {
  return SCROLL_PREFIX + url;
}

function scrollerKey(el: Element): string | null {
  if (!(el instanceof HTMLElement)) return null;
  const named = el.getAttribute("data-sc-scroll") ?? el.id ?? el.getAttribute("data-testid");
  if (named) return named.startsWith("#") || named.includes("=") ? named : `[data-sc-scroll="${named}"],#${CSS.escape(named)},[data-testid="${CSS.escape(named)}"]`;
  if (el.tagName === "MAIN") return "main";
  if (el.tagName === "ASIDE") return "aside";
  return null;
}

export function captureScroll(): ScrollShot {
  const els: ScrollShot["els"] = [];
  if (typeof document === "undefined") return { winX: 0, winY: 0, els };
  const seen = new Set<Element>();
  const consider = (el: Element | null) => {
    if (!el || seen.has(el) || !(el instanceof HTMLElement)) return;
    if (el.scrollHeight <= el.clientHeight + 4 && el.scrollWidth <= el.clientWidth + 4) return;
    if (!el.scrollTop && !el.scrollLeft) return;
    const key = scrollerKey(el);
    if (!key) return;
    seen.add(el);
    els.push({ key, top: el.scrollTop, left: el.scrollLeft });
  };
  document.querySelectorAll("main, aside, [data-sc-scroll]").forEach(consider);
  for (const el of document.querySelectorAll("div, section, nav, ul, article")) {
    const st = getComputedStyle(el);
    if (st.overflowY === "auto" || st.overflowY === "scroll" || st.overflowX === "auto" || st.overflowX === "scroll") consider(el);
  }
  return { winX: window.scrollX, winY: window.scrollY, els };
}

export function saveScroll(url: string, shot?: ScrollShot) {
  if (!url) return;
  try { sessionStorage.setItem(scrollKey(url), JSON.stringify(shot ?? captureScroll())); } catch { /* ignore */ }
}

export function readScroll(url: string): ScrollShot | null {
  try {
    const raw = sessionStorage.getItem(scrollKey(url));
    if (!raw) return null;
    const v = JSON.parse(raw) as ScrollShot;
    if (typeof v?.winY !== "number") return null;
    return v;
  } catch {
    return null;
  }
}

export function applyScroll(shot: ScrollShot) {
  if (typeof window === "undefined") return;
  window.scrollTo(shot.winX, shot.winY);
  for (const e of shot.els) {
    const el = document.querySelector(e.key);
    if (el instanceof HTMLElement) { el.scrollTop = e.top; el.scrollLeft = e.left; }
  }
}
