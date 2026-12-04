import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { hashInputs, cacheMatches, sharedInputs, drawingInputs, questionInputs } from './build-cache.mjs';

test('tool edits invalidate dependent frontends without invalidating unrelated tools', () => {
  const root = mkdtempSync(join(tmpdir(), 'toolbox-cache-'));
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const hashes = () => [drawingInputs, questionInputs, sharedInputs].map(paths => hashInputs(root, paths));
  try {
    put('MathDraw/src/DrawingWorkbench.tsx', 'before');
    const before = hashes();
    put('MathDraw/src/DrawingWorkbench.tsx', 'after');
    const afterDrawing = hashes();
    assert.notEqual(before[0], afterDrawing[0]);
    assert.deepEqual(before.slice(1), afterDrawing.slice(1));
    put('PaperManager/src/papers.tsx', 'new paper feature');
    const afterPapers = hashes();
    assert.equal(afterDrawing[0], afterPapers[0]);
    assert.notEqual(afterDrawing[1], afterPapers[1]);
    assert.equal(afterDrawing[2], afterPapers[2]);
    put('src/toolboxTheme.ts', 'shared theme');
    const afterShared = hashes();
    for (let i = 0; i < 3; i++) assert.notEqual(afterPapers[i], afterShared[i]);
    rmSync(join(root, 'PaperManager'), { recursive: true });
    assert.notEqual(hashes()[1], afterShared[1]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('cache requires both matching inputs and an existing artifact', () => {
  const root = mkdtempSync(join(tmpdir(), 'toolbox-artifact-'));
  try {
    const file = join(root, 'tool.exe');
    assert.equal(cacheMatches({ fingerprint: 'a' }, 'a', file), false);
    writeFileSync(file, 'binary');
    assert.equal(cacheMatches({ fingerprint: 'a' }, 'a', file), true);
    assert.equal(cacheMatches({ fingerprint: 'a' }, 'b', file), false);
    assert.equal(cacheMatches(undefined, 'a', file), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
