import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import { parseWithLines } from './lines.js';
import { findPluginRoot } from '../paths.js';

// Resolved from the plugin root so the same code works from the sources and the bundles.
const schemasDir = path.join(findPluginRoot(import.meta.url), 'schemas');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(schemasDir, name), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
const checkShape = ajv.compile(readJson('flow.schema.json'));
export const checkSettingsShape = ajv.compile(readJson('settings.schema.json'));

export const GATE_VARS = new Set([
  'tests.result', 'tests.failed', 'attempt', 'files_changed', 'git.dirty', 'stage.duration', 'plan.needs_answers',
]);

const dotted = (segs) => segs.join('.');
const unescape = (p) => p.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

// Convert ajv errors to Issues (segments are kept for line lookup).
export function shapeIssues(validate) {
  const out = [];
  for (const e of validate.errors ?? []) {
    if (e.keyword === 'if') continue;
    let segs = unescape(e.instancePath);
    let message;
    if (e.keyword === 'additionalProperties') {
      segs = [...segs, e.params.additionalProperty];
      message = `unknown field '${e.params.additionalProperty}'`;
    } else if (e.keyword === 'propertyNames') {
      segs = [...segs, e.params.propertyName];
      message = `invalid step id '${e.params.propertyName}' (use lowercase letters, digits and _)`;
    } else if (e.keyword === 'enum') {
      message = `must be one of ${e.params.allowedValues.join(', ')}`;
    } else if (e.keyword === 'required') {
      message = `missing required field '${e.params.missingProperty}'`;
    } else {
      message = e.message;
    }
    out.push({ message: `${dotted(segs) || '(root)'}: ${message}`, segs });
  }
  return out;
}

export function validateFlow(doc, sourceText) {
  const errors = [];
  const warnings = [];
  const lines = sourceText ? parseWithLines(sourceText) : null;
  const add = (list, message, segs) => {
    const issue = { message, path: dotted(segs) };
    const line = lines?.lineOf(segs);
    if (line) issue.line = line;
    list.push(issue);
  };

  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    add(errors, 'flow must be a mapping', []);
    return { errors, warnings };
  }

  if (!checkShape(doc)) {
    for (const i of shapeIssues(checkShape)) add(errors, i.message, i.segs);
    return { errors, warnings };
  }

  const steps = doc.steps;
  const ids = Object.keys(steps);
  const exists = (id) => Object.prototype.hasOwnProperty.call(steps, id);
  const edgesOf = (s) => (s.type === 'stage' ? [['next', s.next]] : s.type === 'gate' ? [['yes', s.yes], ['no', s.no]] : []);

  if (!exists(doc.start)) add(errors, `unknown step '${doc.start}' in start`, ['start']);
  if (doc.iterate_from !== undefined && steps[doc.iterate_from]?.type !== 'stage') {
    add(errors, `iterate_from must name a stage, got '${doc.iterate_from}'`, ['iterate_from']);
  }

  for (const id of ids) {
    const s = steps[id];
    for (const [field, target] of edgesOf(s)) {
      if (!exists(target)) add(errors, `unknown step '${target}' in ${field}`, ['steps', id, field]);
    }
    if (s.type === 'gate' && !GATE_VARS.has(s.when.var)) {
      add(errors, `unknown variable '${s.when.var}' (allowed: ${[...GATE_VARS].join(', ')})`, ['steps', id, 'when', 'var']);
    }
    if (s.type === 'stage' && s.tier && s.tier !== 'inherit' && !s.agent) {
      add(warnings, 'tier without agent is advisory only', ['steps', id, 'tier']);
    }
  }

  // Reachability from start; disabled stages are ordinary nodes.
  if (exists(doc.start)) {
    const seen = new Set();
    const stack = [doc.start];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      for (const [, t] of edgesOf(steps[id])) if (exists(t)) stack.push(t);
    }
    for (const id of ids) {
      if (!seen.has(id)) add(warnings, `unreachable step '${id}'`, ['steps', id]);
    }
  }

  // Cycles that do not pass through any gate: DFS over stage->stage edges only.
  const state = new Map(); // 1 = on stack, 2 = done
  const reported = new Set();
  const visit = (id, trail) => {
    state.set(id, 1);
    trail.push(id);
    const s = steps[id];
    if (s.type === 'stage' && exists(s.next) && steps[s.next].type === 'stage') {
      const n = s.next;
      if (state.get(n) === 1) {
        const cyc = trail.slice(trail.indexOf(n));
        const key = [...cyc].sort().join(',');
        if (!reported.has(key)) {
          reported.add(key);
          add(errors, `cycle without a gate: ${[...cyc, n].join(' -> ')}`, ['steps', n]);
        }
      } else if (!state.get(n)) visit(n, trail);
    }
    trail.pop();
    state.set(id, 2);
  };
  for (const id of ids) if (steps[id].type === 'stage' && !state.get(id)) visit(id, []);

  return { errors, warnings };
}
