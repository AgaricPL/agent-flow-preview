import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { redact } from '../redact.js';
import { archiveFile, archiveSettings, folder, regularFile, safeName } from './storage.js';

const textTypes = ['tests', ['.json', '.txt', '.log']];
const types = new Map([
  ['screenshot', ['screenshots', ['.png', '.jpg', '.jpeg']]],
  ['video', ['videos', ['.webm', '.mp4']]],
  ['trace', ['traces', ['.zip']]],
  ['test', textTypes], ['measurement', textTypes], ['api', textTypes],
]);
const signatures = {
  '.png': '89504e470d0a1a0a', '.jpg': 'ffd8ff', '.jpeg': 'ffd8ff',
  '.webm': '1a45dfa3', '.mp4': '66747970', '.zip': '504b0304',
};

export function mask(value) {
  if (typeof value !== 'string') return value;
  return redact(value)
    .replace(/((?:authorization|(?:set-)?cookie)["']?\s*[:=]\s*)[^\n\r]+/gi, '$1***')
    .replace(/(https?:\/\/)[^\s/]+@/gi, '$1***@');
}

export function sanitize(value) {
  return JSON.parse(JSON.stringify(value, (k, v) =>
    /(?:authorization|cookie|password|token|secret|api[-_]?key)$/i.test(k)
      ? '***' : mask(v)));
}

function stagedFile(home, run, source) {
  const dir = folder(home, ['staging', run.project, run.id]);
  if (!path.isAbsolute(source)) throw new Error('Expected an absolute evidence source path.');
  const parts = path.relative(dir, source).split(path.sep);
  const name = parts.pop();
  // Playwright names videos page@<id>.webm. The archive uses the evidence ID.
  safeName(name.replaceAll('@', '-'));
  const file = path.join(folder(dir, parts), name);
  regularFile(file);
  return file;
}

function digest(file) {
  const hash = createHash('sha256');
  const chunk = Buffer.allocUnsafe(128 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let bytes;
    while ((bytes = fs.readSync(fd, chunk)) > 0) hash.update(chunk.subarray(0, bytes));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function copyEvidence(source, target, ext) {
  const { size } = regularFile(source);
  let assertion;
  if (signatures[ext]) {
    const fd = fs.openSync(source, 'r');
    const bytes = Buffer.alloc(8);
    try { fs.readSync(fd, bytes, 0, bytes.length, ext === '.mp4' ? 4 : 0); }
    finally { fs.closeSync(fd); }
    if (!bytes.toString('hex').startsWith(signatures[ext]) || size <= 8) throw new Error('Unrecognized media format.');
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  } else {
    if (size > 8 * 1024 * 1024) throw new Error('Use a smaller test summary (maximum 8 MiB).');
    const text = fs.readFileSync(source, 'utf8');
    if (!text.trim() || text.includes('\0')) throw new Error('Expected non-empty text.');
    const json = ext === '.json' ? JSON.parse(text) : undefined;
    if (json && ['expected','actual'].every(k => Object.hasOwn(json, k))) {
      const {expected, actual} = json;
      const scalar = v => typeof v === 'boolean' || Number.isFinite(v) ||
        (typeof v === 'string' && v.trim().length > 0 && v.length <= 2000);
      if (!scalar(expected) || !scalar(actual)) throw new Error('Use non-empty scalar assertion values.');
      assertion = {expected: mask(expected), actual: mask(actual), passed: expected === actual};
    }
    const data = ext === '.json' ? JSON.stringify(sanitize(json), null, 2) : mask(text);
    fs.writeFileSync(target, data, { flag: 'wx', mode: 0o600 });
  }
  return assertion;
}

export function registerEvidence(home, run, input) {
  const { id, kind, label, criterionId } = input;
  safeName(id);
  if (run.evidence?.some((e) => e.id === id)) throw new Error('Duplicate evidence ID.');
  const source = stagedFile(home, run, input.source);
  const ext = path.extname(source).toLowerCase();
  const [subdir, allowed] = types.get(kind) ?? [];
  if (!allowed?.includes(ext)) throw new Error('The evidence kind and extension do not match.');
  const root = archiveSettings(home).features.directory;
  const dir = folder(root, [run.project, run.id, subdir], true);
  const target = path.join(dir, id + ext);
  const assertion = copyEvidence(source, target, ext);
  return { id, kind, ...(assertion && { assertion }), label: mask(label), criterionId, path: subdir + '/' + id + ext,
    sizeBytes: regularFile(target).size, sha256: digest(target) };
}

export function verifyEvidence(home, run) {
  const root = archiveSettings(home).features.directory;
  for (const entry of run.evidence ?? []) {
    if (digest(archiveFile(root, run, entry.path)) !== entry.sha256) throw new Error('Evidence changed: ' + entry.id);
  }
}
