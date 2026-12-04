/**
 * Copy-trim round: no explanatory subtitles or long prose in the UI, the in-app docs (/docs) with role-scoped access and stable
 * anchors, the markdown renderer, the sitewide InfoTip, and the docs entries in the assistant's knowledge index.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Viewer } from "@/lib/auth";
import { parseDoc } from "@/lib/docs/parse";
import { DOCS, getDoc, docVisible, docsFor, whoIs, searchDocs } from "@/lib/docs";
import { Markdown } from "@/lib/docs/render";
import { InfoTip } from "@/components/ui/Tooltip";
import { buildDocs } from "@/lib/ai/knowledge/scan";
import { KNOWLEDGE, knowledgeFor } from "@/lib/ai/knowledge";
import { allowedPages } from "@/lib/nav";

const root = process.cwd();
const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else out.push(p); } return out; };
const tsx = walk("src").filter((f) => f.endsWith(".tsx") && !f.includes(`${path.sep}docs${path.sep}`));

type M = { tenantId: string; tenantName: string; tenantType: string; role: string };
const mem = (role: string, t = "T"): M => ({ tenantId: t, tenantName: t, tenantType: role === "agency_officer" ? "agency" : "operator", role });
const viewer = (memberships: M[] = [], over: Partial<Viewer> = {}): Viewer =>
  ({ user: { id: "u", accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

describe("no wordy copy in the UI", () => {
  it("headings render no subtitle and nothing passes one", () => {
    const hits = tsx.filter((f) => /\bsubtitle\b/.test(fs.readFileSync(f, "utf8")) && !f.endsWith("heading.tsx"));
    expect(hits).toEqual([]);
    const heading = fs.readFileSync("src/components/admin/heading.tsx", "utf8");
    expect(heading).not.toMatch(/subtitle\??:/);
    expect(heading).not.toMatch(/\{subtitle/);
  });
  it("Panel hints are short status text, never prose", () => {
    const long: string[] = [];
    for (const f of tsx) for (const m of fs.readFileSync(f, "utf8").matchAll(/\bhint=("([^"]*)"|\{`([^`]*)`\})/g)) { const t = (m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, ""); if (t.length > 45) long.push(`${f}: ${t.slice(0, 60)}`); }
    expect(long).toEqual([]);
  });
  it("only legal consent wording runs past 80 characters in JSX text", () => {
    const long: string[] = [];
    for (const f of tsx) fs.readFileSync(f, "utf8").split("\n").forEach((l, i) => { for (const m of l.matchAll(/>\s*([A-Za-z][^<>{}=\n]{80,})</g)) long.push(`${f}:${i + 1}`); });
    expect(long.sort()).toEqual(["src/app/book/[tripId]/BookForm.tsx:29", "src/app/park/trips/[id]/Boarding.tsx:48"].sort());
  });
});

describe("docs files", () => {
  it("every file parses with unique slugs, valid access and unique anchors", () => {
    const files = fs.readdirSync("docs/site").filter((f) => f.endsWith(".md") && !f.startsWith("_"));
    expect(DOCS.length).toBe(files.length);
    expect(new Set(DOCS.map((d) => d.slug)).size).toBe(DOCS.length);
    for (const d of DOCS) {
      expect(["public", "signed-in", "staff"]).toContain(d.access);
      if (d.access === "staff") expect(d.pages.length, d.slug).toBeGreaterThan(0);
      expect(d.sections.length, d.slug).toBeGreaterThan(0);
      const ids = d.sections.map((s) => s.id);
      expect(new Set(ids).size, d.slug).toBe(ids.length);
    }
  });
  it("covers every area the brief names", () => {
    for (const slug of ["getting-started", "live-map", "control-room", "incidents", "manifests-privacy", "parks-departures", "finance", "admin-settings", "verification", "ai-assistant", "messaging", "apps", "start-park-clerk", "start-operator", "start-central", "start-agency", "start-driver"]) expect(getDoc(slug), slug).toBeTruthy();
  });
  it("every InfoTip and internal docs link points at a real anchor", () => {
    const ok = (ref: string) => { const [slug, a] = ref.split("#"); const d = getDoc(slug!); return !!d && (!a || d.sections.some((s) => s.id === a)); };
    const bad: string[] = [];
    for (const f of walk("src").filter((x) => /\.(tsx|ts)$/.test(x))) for (const m of fs.readFileSync(f, "utf8").matchAll(/\bdoc[=:]\s*\{?"([a-z-]+(?:#[a-z0-9-]+)?)"/g)) if (!ok(m[1]!)) bad.push(`${f}: ${m[1]}`);
    for (const d of DOCS) for (const m of d.body.matchAll(/\]\(\/docs\/([a-z-]+(?:#[a-z0-9-]+)?)\)/g)) if (!ok(m[1]!)) bad.push(`${d.slug}: ${m[1]}`);
    expect(bad).toEqual([]);
  });
  it("the committed bundle matches the markdown sources", () => {
    expect(JSON.parse(fs.readFileSync("src/lib/docs/site-docs.json", "utf8")).docs).toEqual(buildDocs(root));
  });
});

describe("docs access follows the assistant's role filtering", () => {
  const anon = whoIs(null);
  const clerk = viewer([mem("park_clerk")]);
  const control = viewer([mem("control_operator")]);
  const driver = viewer([mem("driver")]);
  const sup = viewer([], { isSuperAdmin: true });
  const slugs = (v: Viewer | null) => docsFor(v).map((d) => d.slug);
  it("visitors read public docs only", () => {
    expect(DOCS.filter((d) => docVisible(d, anon)).every((d) => d.access === "public")).toBe(true);
    expect(slugs(null)).toEqual(expect.arrayContaining(["getting-started", "live-map", "privacy", "apps"]));
    expect(slugs(null)).not.toContain("admin-settings");
    expect(slugs(null)).not.toContain("account-security");
  });
  it("signed-in accounts also get account docs; staff docs depend on the pages the role can open", () => {
    expect(slugs(driver)).toContain("account-security");
    expect(slugs(driver)).not.toContain("admin-settings");
    expect(slugs(clerk)).toContain("parks-departures");
    expect(slugs(clerk)).not.toContain("finance");
    expect(slugs(control)).toContain("control-room");
    expect(slugs(control)).not.toContain("admin-settings");
  });
  it("the super admin reads everything", () => { expect(slugs(sup).length).toBe(DOCS.length); });
  it("a staff doc is visible exactly when one of its pages is allowed", () => {
    for (const v of [clerk, control, driver, viewer([mem("agency_officer")])]) {
      const pages = allowedPages(v).map((p) => p.href);
      for (const d of DOCS.filter((x) => x.access === "staff")) expect(docVisible(d, whoIs(v)), d.slug).toBe(d.pages.some((p) => pages.includes(p)));
    }
  });
  it("the knowledge index never returns a doc the viewer cannot open", () => {
    for (const v of [null, clerk, control, driver, sup]) {
      const allowed = v ? allowedPages(v) : [];
      const got = knowledgeFor(allowed, KNOWLEDGE, { isSuper: !!v?.isSuperAdmin, signedIn: !!v }).filter((e) => e.kind === "doc");
      const visible = new Set(slugs(v));
      expect(got.length).toBeGreaterThan(0);
      for (const e of got) expect(visible.has(e.route.replace("/docs/", "")), `${e.id}`).toBe(true);
    }
  });
  it("searching finds sections by heading and body", () => {
    expect(searchDocs(DOCS, "duress pin")[0]?.slug).toBeTruthy();
    expect(searchDocs(DOCS, "settlement")[0]?.slug).toBe("finance");
    expect(searchDocs(DOCS, "zzzz-nothing")).toEqual([]);
  });
});

describe("markdown renderer", () => {
  const html = (md: string) => renderToStaticMarkup(createElement(Markdown, { md }));
  it("renders lists, tables, notes, code and links, and escapes raw HTML", () => {
    const out = html("Hello **bold** and `code`.\n\n- one\n- two\n\n> Note: careful\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[Docs](/docs/privacy#rights)");
    expect(out).toMatch(/<strong[^>]*>bold<\/strong>/);
    expect(out).toMatch(/<li[^>]*>one<\/li>/);
    expect(out).toContain("<table");
    expect(out).toContain("<aside");
    expect(out).not.toContain("<script>");
    expect(out).toContain('href="/docs/privacy#rights"');
  });
  it("parses front matter and explicit anchors", () => {
    const d = parseDoc("x", "---\ntitle: T\naccess: public\n---\nintro\n\n## Hello world {#hw}\ntext\n\n## Plain heading\nmore");
    expect(d.sections.map((s) => s.id)).toEqual(["hw", "plain-heading"]);
    expect(d.access).toBe("public");
  });
});

describe("InfoTip", () => {
  it("is a labelled, keyboard-focusable button that is closed by default", () => {
    const out = renderToStaticMarkup(createElement(InfoTip, { text: "Short text", doc: "finance#settlement" }));
    expect(out).toContain("<button");
    expect(out).toContain('aria-label="More information"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("Short text");
  });
});
