/**
 * Map attribution (bottom-right on every map). Super admins can edit it in Settings; it may contain a little HTML,
 * which is sanitised here with a strict allow-list before it is stored and again before it is rendered:
 *  - tags: a, b, i, em, strong, span, small, br (everything else is dropped, its text kept and escaped);
 *  - on <a>: href (http, https or mailto only), target (_blank or _self), rel and title; target="_blank" always gets
 *    rel="noopener noreferrer";
 *  - on <span>: title only. No style, class, id or on* handlers anywhere; <script>/<style> content is removed entirely.
 * Pure (no DOM), so it runs the same on the server and in the browser and can be unit-tested.
 */
export const CISTECH_MAP_URL = "https://maps.collab.name.ng";
export const DEFAULT_ATTRIBUTION =
  `<a href="${CISTECH_MAP_URL}" target="_blank" rel="noopener">CisTech Map</a> | ` +
  `<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">© OpenMapTiles</a> ` +
  `Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>`;
export const ATTRIBUTION_MAX = 2000;

const ALLOWED = new Set(["a", "b", "i", "em", "strong", "span", "small", "br"]);
const VOID = new Set(["br"]);
const DROP_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "textarea", "title", "svg", "math"]);

const ENT: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENT[c]);
/** Decode the few entities people type, so "&amp;" stays one "&" and "&copy;" becomes "©" before re-escaping. */
const decode = (s: string) => s
  .replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp|copy);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&"; if (k === "lt") return "<"; if (k === "gt") return ">"; if (k === "quot") return '"'; if (k === "apos") return "'";
    if (k === "nbsp") return "\u00a0"; if (k === "copy") return "©";
    const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : "";
  });

function safeHref(raw: string): string | null {
  const v = decode(raw).replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
  if (/^(https?:\/\/|mailto:)/i.test(v)) return v;
  return null;
}

function attrsOf(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

function openTag(name: string, attrSrc: string): string {
  const a = attrsOf(attrSrc);
  const parts: string[] = [];
  if (name === "a") {
    const href = a.has("href") ? safeHref(a.get("href")!) : null;
    if (href) parts.push(`href="${esc(href)}"`);
    const target = (a.get("target") ?? "").toLowerCase();
    if (target === "_blank" || target === "_self") parts.push(`target="${target}"`);
    const relWords = new Set((a.get("rel") ?? "").toLowerCase().split(/\s+/).filter((w) => /^(noopener|noreferrer|nofollow|external|license)$/.test(w)));
    if (target === "_blank") { relWords.add("noopener"); relWords.add("noreferrer"); }
    if (relWords.size) parts.push(`rel="${[...relWords].join(" ")}"`);
  }
  if ((name === "a" || name === "span") && a.get("title")) parts.push(`title="${esc(decode(a.get("title")!).slice(0, 200))}"`);
  return `<${name}${parts.length ? " " + parts.join(" ") : ""}>`;
}

/** Returns safe HTML: only the allowed tags and attributes, all text escaped, tags balanced. */
export function sanitizeAttribution(input: string | null | undefined): string {
  const src = String(input ?? "").slice(0, ATTRIBUTION_MAX * 2);
  let out = "";
  const stack: string[] = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { out += esc(decode(src.slice(i))); break; }
    out += esc(decode(src.slice(i, lt)));
    // Comments and <!doctype>/<?...> are removed.
    if (src.startsWith("<!--", lt)) { const e = src.indexOf("-->", lt + 4); i = e < 0 ? src.length : e + 3; continue; }
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(src.slice(lt));
    if (!m) {
      if (/^<[!?]/.test(src.slice(lt))) { const e = src.indexOf(">", lt); i = e < 0 ? src.length : e + 1; continue; }
      out += "&lt;"; i = lt + 1; continue;
    }
    const closing = !!m[1], name = m[2].toLowerCase(), attrSrc = m[3] ?? "";
    i = lt + m[0].length;
    if (DROP_CONTENT.has(name)) {
      if (!closing && !/\/\s*$/.test(attrSrc)) { const re = new RegExp(`<\\s*/\\s*${name}\\s*>`, "i"); const rest = src.slice(i); const e = rest.search(re); i = e < 0 ? src.length : i + e + (rest.slice(e).match(re)![0].length); }
      continue;
    }
    if (!ALLOWED.has(name)) continue;
    if (VOID.has(name)) { if (!closing) out += "<br>"; continue; }
    if (closing) {
      const at = stack.lastIndexOf(name);
      if (at < 0) continue;
      while (stack.length > at) out += `</${stack.pop()}>`;
      continue;
    }
    if (stack.length >= 8) continue;
    out += openTag(name, attrSrc);
    stack.push(name);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out.slice(0, ATTRIBUTION_MAX * 3);
}

/** The attribution to use: the saved one when it sanitises to something, else the default. */
export function effectiveAttribution(saved: string | null | undefined): string {
  const s = sanitizeAttribution(saved ?? "");
  return s.replace(/<[^>]*>/g, "").trim() ? s : sanitizeAttribution(DEFAULT_ATTRIBUTION);
}
