import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Hash inputs, including path names and missing files, independently of mtimes.
export function hashInputs(root, paths) {
  const hash = createHash('sha256');
  function visit(relative) {
    hash.update(relative + '\0');
    const file = join(root, relative);
    if (!existsSync(file)) { hash.update('missing\0'); return; }
    if (statSync(file).isDirectory()) {
      for (const name of readdirSync(file).sort()) visit(join(relative, name));
    } else hash.update(readFileSync(file));
  }
  for (const path of paths) visit(path);
  return hash.digest('hex');
}

export function cacheMatches(record, fingerprint, artifact) {
  return record?.fingerprint === fingerprint && existsSync(artifact);
}

export const sharedInputs = ["package.json", "package-lock.json", "vite.config.ts", "tsconfig.json", "index.html", "src", "public"];
export const launcherInputs = [...sharedInputs, "../无厘头荒诞句子精选557条.txt"];
export const drawingInputs = [...launcherInputs, "scripts-build-player.mjs", "MathDraw/src", "MathSlides/src"];
export const questionInputs = ["ProblemManager/package.json", "ProblemManager/tsconfig.json", "ProblemManager/vite.config.ts",
  "ProblemManager/index.html", "ProblemManager/src", "ProblemManager/public", "PaperManager/src", ...sharedInputs];
