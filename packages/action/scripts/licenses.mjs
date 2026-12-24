// After a build: list every third-party package bundled into dist/index.js with its licence text,
// in dist/licenses.txt, and remove the build metafile. Reads only local files.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** "../../node_modules/@actions/core/lib/core.js" -> "@actions/core" */
function packageOf(input) {
  const parts = input.replace(/\\/g, "/").split("/");
  const i = parts.lastIndexOf("node_modules");
  if (i < 0) return null;
  const a = parts[i + 1];
  if (!a) return null;
  return a.startsWith("@") ? `${a}/${parts[i + 2]}` : a;
}

function findPackageDir(pkgDir, name) {
  // Walk up from the action folder, like Node's resolver.
  let dir = pkgDir;
  for (let n = 0; n < 6; n++) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    dir = join(dir, "..");
  }
  return null;
}

export async function writeLicenses(pkgDir) {
  const dist = join(pkgDir, "dist");
  const metaPath = readdirSync(dist).find((f) => f.startsWith("metafile-") && f.endsWith(".json"));
  if (!metaPath) throw new Error("licenses: no metafile in dist");
  const meta = JSON.parse(readFileSync(join(dist, metaPath), "utf8"));
  rmSync(join(dist, metaPath));
  const names = new Set();
  for (const output of Object.values(meta.outputs)) {
    for (const input of Object.keys(output.inputs ?? {})) {
      const name = packageOf(input);
      if (name) names.add(name);
    }
  }
  const blocks = [];
  for (const name of [...names].sort()) {
    const dir = findPackageDir(pkgDir, name);
    if (!dir) throw new Error(`licenses: cannot find ${name}`);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
    const text = file ? readFileSync(join(dir, file), "utf8").trim() : `License: ${pkg.license ?? "unknown"} (no licence file in the package)`;
    blocks.push(`${pkg.name}@${pkg.version}\nLicense: ${pkg.license ?? "unknown"}\n\n${text}`);
  }
  const header =
    "Third-party code bundled into dist/index.js.\n" +
    "Breakdate's own code (@breakdate/core, @breakdate/data and this action) is MIT, Copyright 2026 Lumooo Labs.\n";
  writeFileSync(join(dist, "licenses.txt"), `${header}\n${"=".repeat(72)}\n\n${blocks.join(`\n\n${"=".repeat(72)}\n\n`)}\n`);
}
