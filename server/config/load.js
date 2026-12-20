import fs from 'node:fs';
import path from 'node:path';
import { deepMerge } from './merge.js';
import { agentflowHome } from '../paths.js';
import { parseWithLines } from '../flow/lines.js';
import { validateFlow, checkSettingsShape, shapeIssues } from '../flow/validate.js';

// Options that affect every project on the machine (one board, one runs store).
const GLOBAL_ONLY_OPTIONS = ['port', 'retention_days'];

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function leaves(obj, prefix, out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const p = `${prefix}.${k}`;
    if (isPlain(v) && Object.keys(v).length) leaves(v, p, out);
    else out[p] = true;
  }
  return out;
}

function stamp(origins, prefix, obj, layer) {
  for (const p of Object.keys(leaves(obj, prefix))) origins[p] = layer;
}

// Read a YAML file whose root must be a mapping. Returns { value, text, parsed }
// or null (missing file is silent; unreadable/invalid pushes a warning).
function readLayerFile(file, warnings, { optional }) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' && optional) return null;
    if (optional) {
      warnings.push({ message: `cannot read file: ${err.message}`, path: file });
      return null;
    }
    throw new Error(`agentflow: plugin file missing or unreadable: ${file}`);
  }
  const parsed = parseWithLines(text);
  if (parsed.syntaxError) {
    if (!optional) throw new Error(`agentflow: invalid plugin file ${file}: ${parsed.syntaxError.message}`);
    const w = { message: `invalid YAML, file skipped: ${parsed.syntaxError.message}`, path: file };
    if (parsed.syntaxError.line) w.line = parsed.syntaxError.line;
    warnings.push(w);
    return null;
  }
  if (!isPlain(parsed.value)) {
    if (!optional) throw new Error(`agentflow: plugin file root is not a mapping: ${file}`);
    warnings.push({ message: 'file skipped: root must be a mapping', path: file, line: 1 });
    return null;
  }
  return { value: parsed.value, parsed };
}

function checkSettings(layer, file, warnings, optional) {
  if (checkSettingsShape(layer.value)) return true;
  const issues = shapeIssues(checkSettingsShape);
  if (!optional) throw new Error(`agentflow: invalid plugin settings ${file}: ${issues[0].message}`);
  for (const i of issues) {
    const w = { message: `${i.message}; file skipped`, path: file };
    const line = layer.parsed.lineOf(i.segs);
    if (line) w.line = line;
    warnings.push(w);
  }
  return false;
}

export function loadConfig({ pluginRoot, projectDir, skill, tool, env = process.env }) {
  const warnings = [];
  const files = [];
  const origins = {};

  // Layer 1: plugin defaults (a failure here is a packaging bug and throws).
  const defSettingsFile = path.join(pluginRoot, 'defaults', 'settings.yaml');
  const defFlowFile = path.join(pluginRoot, 'skills', skill, 'flow.yaml');
  const defSettings = readLayerFile(defSettingsFile, warnings, { optional: false });
  checkSettings(defSettings, defSettingsFile, warnings, false);
  const defFlowLayer = readLayerFile(defFlowFile, warnings, { optional: false });
  const flowText = fs.readFileSync(defFlowFile, 'utf8');
  const defCheck = validateFlow(defFlowLayer.value, flowText);
  if (defCheck.errors.length) {
    throw new Error(`agentflow: invalid plugin flow ${defFlowFile}: ${defCheck.errors[0].message}`);
  }
  files.push(defSettingsFile, defFlowFile);

  const pluginFlow = defFlowLayer.value;
  let settings = defSettings.value; // global-layer settings (plugin + user), no project tools
  let flow = pluginFlow;
  stamp(origins, 'settings', defSettings.value, 'plugin');
  stamp(origins, 'flow', pluginFlow, 'plugin');

  // Layer 2: user (global).
  const userFile = path.join(agentflowHome(env), 'settings.yaml');
  const user = readLayerFile(userFile, warnings, { optional: true });
  if (user && checkSettings(user, userFile, warnings, true)) {
    files.push(userFile);
    const { flow: userFlowSection, ...userSettings } = user.value;
    settings = deepMerge(settings, userSettings);
    stamp(origins, 'settings', userSettings, 'user');
    // dev-loop was the skill's previous name. An old settings key still applies.
    const section = userFlowSection?.[skill] !== undefined
      ? userFlowSection[skill]
      : (skill === 'agent-flow-preview' ? userFlowSection?.['dev-loop'] : undefined);
    if (section !== undefined) {
      if (isPlain(section)) {
        flow = deepMerge(flow, section);
        stamp(origins, 'flow', section, 'user');
      } else {
        warnings.push({ message: `flow.${skill} must be a mapping; ignored`, path: userFile });
      }
    }
  }

  // Layer 3: project.
  const projDir = path.join(projectDir, '.agentflow');
  const projSettingsFile = path.join(projDir, 'settings.yaml');
  const proj = readLayerFile(projSettingsFile, warnings, { optional: true });
  if (proj && checkSettings(proj, projSettingsFile, warnings, true)) {
    files.push(projSettingsFile);
    const { tools, flow: _ignored, ...projSettings } = proj.value;
    for (const key of ['git', 'publish', 'features', 'agents']) {
      if (!(key in projSettings)) continue;
      delete projSettings[key];
      warnings.push({ message: key + ' ignored in project layer (global only)', path: projSettingsFile });
    }
    if (tools !== undefined) {
      const w = { message: 'tools.* ignored in project layer (tier->model mapping is global only)', path: projSettingsFile };
      const line = proj.parsed.lineOf(['tools']);
      if (line) w.line = line;
      warnings.push(w);
    }
    if (isPlain(projSettings.options)) {
      const options = { ...projSettings.options };
      for (const key of GLOBAL_ONLY_OPTIONS) {
        if (!(key in options)) continue;
        delete options[key];
        const w = { message: `options.${key} ignored in project layer (global only, set it in ~/.agentflow/settings.yaml)`, path: projSettingsFile };
        const line = proj.parsed.lineOf(['options', key]);
        if (line) w.line = line;
        warnings.push(w);
      }
      projSettings.options = options;
    }
    // Other project options apply; tools and global-only options stay global.
    settings = deepMerge(settings, projSettings);
    stamp(origins, 'settings', projSettings, 'project');
  }

  const currentFlowFile = path.join(projDir, `${skill}.yaml`);
  const legacyFlowFile = path.join(projDir, 'dev-loop.yaml');
  const projFlowFile = skill === 'agent-flow-preview' && !fs.existsSync(currentFlowFile) && fs.existsSync(legacyFlowFile)
    ? legacyFlowFile
    : currentFlowFile;
  const projFlow = readLayerFile(projFlowFile, warnings, { optional: true });
  if (projFlow) {
    files.push(projFlowFile);
    flow = deepMerge(flow, projFlow.value);
    stamp(origins, 'flow', projFlow.value, 'project');
  }

  // Validate the merged flow; fall back to the plugin flow on errors.
  const merged = validateFlow(flow);
  if (merged.errors.length) {
    for (const e of merged.errors) {
      warnings.push({ message: `merged flow invalid, using plugin flow: ${e.message}`, path: e.path });
    }
    flow = pluginFlow;
    for (const k of Object.keys(origins)) if (k.startsWith('flow.')) delete origins[k];
    stamp(origins, 'flow', pluginFlow, 'plugin');
  } else {
    for (const w of merged.warnings) warnings.push(w);
  }

  const { flow: _f, ...settingsOut } = settings;
  const t = settings.tools?.[tool] ?? {};
  const models = {
    high: t.models?.high ?? 'inherit',
    mid: t.models?.mid ?? 'inherit',
    low: t.models?.low ?? 'inherit',
    effort: { ...(t.effort ?? {}) },
  };

  return { flow, settings: settingsOut, models, origins, warnings, files };
}
