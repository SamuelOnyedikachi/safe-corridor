"use client";
/**
 * Scrolls to an in-page anchor and briefly highlights it. `#field-<name>` targets the form field with that name (and
 * focuses it); any other hash targets the element with that id. Waits up to ~4 s for the target (client navigation).
 */
export function flashAnchor(hash: string, tries = 20) {
  const h = decodeURIComponent(hash.replace(/^#/, ""));
  if (!h || typeof document === "undefined") return;
  const find = (): HTMLElement | null => {
    if (h.startsWith("field-")) {
      const name = h.slice(6);
      const el = [...document.getElementsByName(name)].find((e) => (e as HTMLElement).offsetParent !== null) as HTMLElement | undefined;
      return el ?? null;
    }
    return document.getElementById(h);
  };
  const el = find();
  if (!el) { if (tries > 0) setTimeout(() => flashAnchor(hash, tries - 1), 200); return; }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const target = h.startsWith("field-") ? (el.closest("label") as HTMLElement | null) ?? el : el;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: h.startsWith("field-") ? "center" : "start" });
  target.classList.remove("sc-flash"); void target.offsetWidth; target.classList.add("sc-flash");
  target.setAttribute("data-sc-flashed", "1");
  setTimeout(() => target.classList.remove("sc-flash"), 2600);
  if (h.startsWith("field-")) setTimeout(() => { try { el.focus({ preventScroll: true }); } catch { /* ignore */ } }, reduce ? 0 : 450);
}
