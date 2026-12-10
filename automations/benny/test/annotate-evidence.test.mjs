import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/annotate-evidence.py', import.meta.url));

test('annotate-evidence.py image annotates and saves PNG output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'annotate-evidence-test-'));
  try {
    const input = join(dir, 'raw.png');
    const output = join(dir, 'annotated.png');
    execFileSync('python', [
      '-c',
      'import sys; from PIL import Image; Image.new("RGB", (800, 600), (240, 240, 240)).save(sys.argv[1])',
      input,
    ]);

    const stdout = execFileSync('python', [
      script,
      'image',
      input,
      output,
      '--box', '100,100,400,200',
      '--badge', 'TARGET',
      '--title', 'SAU SUA',
      '--caption', 'Dong 1: Hien thi dung vi tri',
    ], { encoding: 'utf8' });

    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.deepEqual(result.size, [800, 600]);
    assert.ok(statSync(output).size > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
