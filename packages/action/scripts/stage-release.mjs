// Copy what the release repo (lumooo-labs/breakdate-action) needs into a folder. Local files only:
// it does not run git, publish or push. Build first: npm run build -w @breakdate/action
// Usage: node packages/action/scripts/stage-release.mjs <out-dir>
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), "..");
// Only the action's own files: the Marketplace lists the release repo as it is.
export const RELEASE_FILES = ["action.yml", "README.md", "LICENSE", "dist/index.js", "dist/licenses.txt"];

export function stageRelease(outDir) {
  const out = resolve(outDir);
  for (const rel of RELEASE_FILES) {
    const from = join(pkgDir, rel);
    if (!existsSync(from)) throw new Error(`Missing ${rel}. Run npm run build -w @breakdate/action first.`);
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    copyFileSync(from, join(out, rel));
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: node packages/action/scripts/stage-release.mjs <out-dir>");
    process.exit(2);
  }
  const out = stageRelease(target);
  console.log(`Staged ${RELEASE_FILES.length} files in ${out}. Commit them all, dist/ included, then tag vX.Y.Z and move the vX tag to it (v0 while the version is 0.x).`);
}
