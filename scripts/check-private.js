import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILTIN = [
  /[A-Z]:\\Users\\[^\\\s]+/i,
  /\.atlassian\.net/i,
  /\/\.auth\//,
  /laragon/i,
];

export function findPrivate(text, extra = []) {
  const patterns = [
    ...BUILTIN,
    ...extra.filter(Boolean).map((p) => new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')),
  ];
  const hits = [];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) hits.push({ pattern: re.source, index: m.index });
  }
  return hits;
}

// These files define or exercise the patterns, so they are not scanned.
const EXCLUDED = new Set(['scripts/check-private.js', 'test/scripts/check-private.test.js']);

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const phrasesFile = path.join(root, '.private-phrases');
  const extra = existsSync(phrasesFile)
    ? readFileSync(phrasesFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    : [];
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)
    .filter((f) => !EXCLUDED.has(f));
  let failed = false;
  for (const f of files) {
    const abs = path.join(root, f);
    // A rebuild can delete a hashed asset that is still in the index.
    if (!existsSync(abs)) continue;
    const buf = readFileSync(abs);
    if (buf.includes(0)) continue; // binary
    for (const hit of findPrivate(buf.toString('utf8'), extra)) {
      failed = true;
      // Report the file only: never echo a private phrase.
      console.error(`private data suspected in ${f} (offset ${hit.index})`);
    }
  }
  if (failed) process.exit(1);
  console.log(`check:private ok (${files.length} files scanned)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
