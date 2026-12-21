import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { findPluginRoot } from '../paths.js';
import { checkSettingsShape } from '../flow/validate.js';
import { deepMerge } from '../config/merge.js';

const readSettings = (file) => parse(fs.readFileSync(file, 'utf8'));
const defaults = readSettings(path.join(findPluginRoot(import.meta.url), 'defaults', 'settings.yaml'));

// Archive placement is a machine setting. Project overrides cannot redirect writes.
export function archiveSettings(home) {
  const file = path.join(home, 'settings.yaml');
  const user = fs.existsSync(file) ? readSettings(file) : {};
  const settings = deepMerge(defaults, checkSettingsShape(user) ? user : {});
  const directory = settings.features?.directory ?? path.resolve(home, 'features');
  if (!path.isAbsolute(directory) || path.parse(directory).root === path.resolve(directory)) {
    throw new Error('features.directory must be an absolute folder path below the drive root.');
  }
  const visible = { features: { directory: path.resolve(directory) } };
  for (const section of ['options', 'git', 'goal', 'agents', 'verification', 'publish', 'retrospective']) {
    if (settings[section]) visible[section] = settings[section];
  }
  return visible;
}

export function safeName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name) ||
      name.endsWith('.') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) {
    throw new Error('Invalid archive name.');
  }
  return name;
}

export function folder(root, parts, create = false) {
  let dir = root;
  for (const part of [null, ...parts]) {
    if (part !== null) dir = path.join(dir, safeName(part));
    if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Expected a directory without links.');
  }
  return dir;
}

export function regularFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || !stat.size) throw new Error('Expected a non-empty file without links.');
  return stat;
}

export function archiveFile(root, run, rel) {
  const parts = rel.split('/');
  const base = safeName(parts.pop());
  const file = path.join(folder(root, [run.project, run.id, ...parts]), base);
  regularFile(file);
  return file;
}

export function readManifest(root, project, id) {
  const file = archiveFile(root, { project, id }, 'feature.json');
  const feature = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (feature.id !== id || feature.project !== project || feature.format !== 'agentflow-feature-v1') {
    throw new Error('Invalid feature manifest.');
  }
  return feature;
}

function directories(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

export function listFeatures(home) {
  const root = archiveSettings(home).features.directory;
  if (!fs.existsSync(root)) return [];
  const rows = [];
  for (const project of directories(folder(root, []))) {
    for (const id of directories(path.join(root, project))) {
      try {
        const { title, status, createdAt, pr, goal, retrospective, evidence, memoryChanges, openIds, summary, sizeBytes } = readManifest(root, project, id);
        rows.push({ project, id, title, status, createdAt, pr, goal, retrospective, evidence, memoryChanges, openIds, summary, sizeBytes, folder: path.join(root, project, id) });
      } catch { /* unfinished or malformed archive */ }
    }
  }
  return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
