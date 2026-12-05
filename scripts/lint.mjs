#!/usr/bin/env node
/**
 * Light lint for secrets and package hygiene. Not a full ESLint run (the app has no ESLint config yet).
 * Fails if a default password is checked in, or if the removed `xlsx` package is reintroduced.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const skip = new Set(["node_modules", ".next", "coverage", "dist", "build", ".git"]);
const forbidden = [
  { re: new RegExp("Demo-Pass-" + "2026"), why: "default sample password must not be stored in the repo" },
  { re: new RegExp("ChangeMe-Local-" + "123"), why: "default super-admin password must not be stored in the repo" },
];
const hits = [];

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else if (st.isFile() && st.size < 2_000_000) {
      if (name === "lint.mjs") continue;
      const text = fs.readFileSync(p, "utf8");
      for (const f of forbidden) {
        if (f.re.test(text)) hits.push(`${path.relative(root, p)}: ${f.why}`);
      }
    }
  }
}

walk(root);

const envEx = fs.readFileSync(path.join(root, ".env.example"), "utf8");
for (const key of ["DEMO_PASSWORD", "DEMO_ACCOUNT_PASSWORD", "SUPER_ADMIN_PASSWORD", "DATA_ENCRYPTION_KEY", "INGEST_SHARED_SECRET"]) {
  const m = envEx.match(new RegExp(`^${key}=(.*)$`, "m"));
  if (m && m[1].trim() && !m[1].trim().startsWith("#")) hits.push(`.env.example: ${key} must be left blank`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (pkg.dependencies?.xlsx || pkg.devDependencies?.xlsx) hits.push("package.json still depends on xlsx; use exceljs (or CSV) instead");

if (hits.length) {
  console.error("lint failed:\n" + hits.map((h) => "  - " + h).join("\n"));
  process.exit(1);
}
console.log("lint ok");
