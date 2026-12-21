// MCP tool handlers. Each handler validates its input, never throws, and
// returns { ok: true, ... } or { ok: false, error: <code>, message }.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readMemory, saveMemory, parseMemoryEvent } from '../features/memory.js';
import { projectSlug, agentflowHome, toolDirs } from '../paths.js';
import { loadConfig } from '../config/load.js';
import { initialState, firstStage, nextStage, restartAt, remainingStages } from '../flow/engine.js';
import { RunStore } from '../runs/store.js';
import { startSegment, endOpenSegment, stepTotals } from '../runs/segments.js';
import { redact } from '../redact.js';
import { generateAgents as realGenerateAgents } from '../agents/generate.js';
import { AGENT_TOOLS } from '../hosts.js';
import { ensureDetachedBoard } from '../board/detach.js';
import { pushJournal, appendRunLog } from '../runs/journal.js';
import { finalizeReport, retrospective } from '../features/index.js';
import { guardedFlow, goalFields, evidenceFields, defineGoal, addEvidence, trackAgent, agentEvents,
  validateStep, checkDelivery, resetIteration, WorkflowError } from '../flow/workflow.js';
import { sharedProjectRoot } from '../paths.js';

const STEP_ID = z.string().min(1).max(100);
const RUN_ID = z.string().min(1).max(300).describe('run_id returned by flow_start ("<project>/<id>")');
const ITERATION = z.string().min(1).max(100);

export const schemas = {
  flow_goal: { run_id: RUN_ID, ...goalFields },
  flow_evidence: { run_id: RUN_ID, ...evidenceFields },
  flow_start: {
    protocol: z.union([z.literal(1), z.literal(2)]).default(2).describe('Use 2 for Agent Flow v2; 1 is for legacy clients only.'),
    retry_id: z.string().regex(/^I-\d{3,}$/).optional().describe('Retry an open project memory item'),
    publish: z.boolean().default(true),
    skill: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(100).default('agent-flow-preview').describe('Flow skill name (default agent-flow-preview)'),
    title: z.string().min(1).max(200).describe('Short title of the task'),
    project_dir: z.string().min(1).max(4096).describe('Absolute path of the workspace root'),
    tool: z.enum(['claude-code','claude-desktop','cursor','cursor-cli','cursor-ide','codex','codex-cli','codex-desktop','antigravity','other']).default('claude-code'),
    task: z.string().max(20000).optional().describe('The user request, verbatim or summarized'),
  },
  flow_step: {
    run_id: RUN_ID,
    step: STEP_ID.describe('Id of the stage you just finished (the directive step)'),
    status: z.enum(['done', 'failed', 'skipped']),
    vars: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional()
      .describe('Gate variables, e.g. {"tests.result":"pass"|"fail"} after Tests, {"plan.needs_answers":false} after Plan'),
    summary: z.string().max(20000).optional().describe('One or two sentences on what the stage did'),
    files: z.array(z.object({ path: z.string().max(4096), change: z.string().max(50) })).max(1000).optional()
      .describe('Files touched: [{path, change: added|modified|deleted}]'),
    commands: z.array(z.string().max(2000)).max(200).optional().describe('Short shell commands run in this stage'),
    model_used: z.string().max(100).optional().describe('Model that actually ran the stage, if known'),
    iteration: ITERATION.optional().describe('Iteration this stage belongs to, when the run has several (flow_event iteration_start); refused if it is not the active one'),
  },
  flow_event: {
    run_id: RUN_ID,
    type: z.enum(['question', 'answer', 'approval_wait', 'approval_done', 'note', 'deviation', 'iteration_start', 'criterion_status', 'project_memory', ...agentEvents]),
    data: z.record(z.string(), z.unknown()).optional()
      .describe('question: {questions:[...]}; answer: {answers:[...]}; approval_wait/approval_done: {command}; note: {text}; deviation: {reason}; iteration_start: {name, branch}'),
  },
  flow_finish: {
    run_id: RUN_ID,
    status: z.enum(['done', 'aborted', 'failed']),
    summary: z.string().max(20000).optional().describe('Final summary of the run'),
    unfixed: z.array(z.string().max(2000)).max(200).optional().describe('Problems left unfixed'),
    remaining: z.enum(['skipped', 'unreported']).optional()
      .describe('Only when stages were never reported: mark the open stage and the rest of the flow with this status instead of refusing status done'),
  },
  flow_status: {
    run_id: RUN_ID,
  },
};

export const descriptions = {
  flow_goal: 'Define measurable criteria with unique IDs and one required evidence kind each. Revisions require a reason.',
  flow_evidence: 'Register evidence from the staging_dir, using an absolute source, criterionId and a unique id. Screenshots require phase before or after. Attach a JSON check with scalar expected and actual to each criterion.',
  flow_start: 'Start an AgentFlow run before working on a task. Send title, project_dir (workspace root) and tool. Returns run_id, board_url (tell the user), open_board when running in Cursor (open that URL in the IDE browser immediately; do not wait for a click), the first directive and agents_reload_needed. Then do the directive stage. directive.subagent names a subagent on the model tier of the stage that you may delegate to when it helps; otherwise do the stage yourself.',
  flow_step: 'Report that a stage finished and get the next directive. Send run_id, step (the directive step), status, vars (always tests.result "pass"/"fail" after Tests; plan.needs_answers after Plan), files, short commands, model_used if known, iteration if the run has iterations. Follow the returned directive; if stop is present, tell the user why, then call flow_finish with status failed.',
  flow_event: 'Record an event in the current stage. project_memory queues a learning, impossible or resolve entry in data.kind. type question (data.questions) before asking the user, answer (data.answers) after the reply; approval_wait (data.command) before a command needing approval, approval_done after it ran; note (data.text); deviation (data.reason); iteration_start (data.name, data.branch) to run the flow again for another branch/PR. A note does not advance the flow: every answer names expected_next.',
  flow_finish: 'Close the run. Call it after the end directive, or with status failed/aborted. status done while a stage is still open is refused with the remaining stages (report them with flow_step) unless remaining is set; after a stop (flow_stopped) finish with failed. Send run_id, status, summary and unfixed (problems left). Returns board_url.',
  flow_status: 'Get the current stage, expected_next, pending stages and per-stage times of a run. Call it first after the context was summarized or a session resumed. Send run_id.',
};

const redactVars = (vars) => Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, redact(v)]));

const round1 = (n) => Math.round(n * 10) / 10;
const TIERS = ['high', 'mid', 'low'];

class ToolError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseRunId(runId) {
  const i = runId.indexOf('/');
  if (i <= 0 || i === runId.length - 1) throw new ToolError('unknown_run', `unknown run: ${runId}`);
  return [runId.slice(0, i), runId.slice(i + 1)];
}

function readVersion(pluginRoot) {
  try { return JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8')).version ?? '0.0.0'; } catch { return '0.0.0'; }
}

// A tier is routed to its model/subagent only when the session has that
// subagent file loaded (run.agentsLoaded[tier]); otherwise it runs in the session.
function configuredModel(run, tier) {
  if (!TIERS.includes(tier) || !AGENT_TOOLS.includes(run.tool) || !run.agentsLoaded?.[tier]) return 'session';
  const m = run.models?.[tier];
  return m && m !== 'inherit' ? m : 'session';
}

function adjustDirective(d, run) {
  if (d.kind !== 'stage') return d;
  return configuredModel(run, d.tier) === 'session' && d.subagent ? { ...d, subagent: null } : d;
}

const DEFAULT_IDLE_MINUTES = 10;
const DEFAULT_STALE_MINUTES = 30;
const stepType = (run, id) => run.flowSnapshot?.steps?.[id]?.type;
const stageLabel = (run, id) => `${id} (${run.flowSnapshot?.steps?.[id]?.title ?? id})`;
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The iteration tag for a new entry of `step`. A first iteration started
// before iterate_from tags entries only from iterate_from on.
function iterationTag(run, step) {
  if (!run.iteration) return {};
  if (run.iterationFrom) {
    if (step !== run.iterationFrom) return {};
    delete run.iterationFrom;
  }
  return { iteration: run.iteration };
}

// The flow reached an end that hands control to the user (notify), or the loop guard.
function stoppedAt(run) {
  const cur = run.currentStep;
  if (!cur) return null;
  const s = run.flowSnapshot?.steps?.[cur];
  if (s ? s.type === 'end' && s.notify === true : cur === 'loop_guard') return s?.title ?? 'Flow loop guard';
  return null;
}

function refuseStopped(run) {
  const title = stoppedAt(run);
  if (title) throw new ToolError('flow_stopped', `the flow stopped and needs the user (${title}): tell the user why, then call flow_finish with status failed`);
}

function expectedNext(run) {
  const cur = run.currentStep;
  if (run.status !== 'running' || !cur) return null;
  if (stoppedAt(run)) return 'flow_finish status=failed';
  if (stepType(run, cur) !== 'stage') return 'flow_finish';
  const it = run.iteration && /\s/.test(run.iteration) ? JSON.stringify(run.iteration) : run.iteration;
  return `flow_step step=${cur}${it ? ` iteration=${it}` : ''}`;
}

// Stages still to report from the current one, the current one included.
// An open stage is always pending, even in a flow with no normal end.
function pendingStages(run) {
  const cur = run.currentStep;
  if (run.status !== 'running' || stepType(run, cur) !== 'stage') return [];
  const left = remainingStages(run.flowSnapshot, cur);
  return left.length ? left : [cur];
}

const emptyLists = () => ({ segments: [], files: [], commands: [], questions: [], approvals: [], gateDecisions: [] });

function openStepEntry(run, d, at) {
  const entry = {
    id: d.step,
    title: d.title,
    status: 'running',
    tier: d.tier,
    subagent: d.subagent,
    modelConfigured: configuredModel(run, d.tier),
    attempt: d.attempt,
    startedAt: at,
    ...iterationTag(run, d.step),
    ...emptyLists(),
  };
  startSegment(entry, 'agent', undefined, at);
  run.steps.push(entry);
  run.currentStep = d.step;
  return entry;
}

function findEntry(run, step) {
  for (let i = run.steps.length - 1; i >= 0; i--) {
    if (run.steps[i].id === step && run.steps[i].status === 'running') return run.steps[i];
  }
  return null;
}

function activeEntry(run) {
  return run.currentStep ? findEntry(run, run.currentStep) : null;
}

// The agent reported a stage other than the running one. Close the running
// stage as skipped and move its open agent time to the reported stage, so
// exactly one stage is running and no time is counted twice.
function deviationEntry(run, step, at) {
  const s = run.flowSnapshot?.steps?.[step];
  const entry = {
    id: step, title: s?.title ?? step, status: 'running', tier: s?.tier ?? 'inherit', subagent: null,
    modelConfigured: 'session', attempt: Math.max(1, run.engine?.attempts?.[step] ?? 0), startedAt: at,
    ...iterationTag(run, step),
    ...emptyLists(),
  };
  const active = activeEntry(run);
  if (active) {
    const open = active.segments.find((x) => !x.endedAt);
    if (open?.kind === 'agent') {
      active.segments.splice(active.segments.indexOf(open), 1);
      entry.segments.push({ kind: 'agent', startedAt: open.startedAt });
    } else {
      endOpenSegment(active, at);
      entry.segments.push({ kind: 'agent', startedAt: at });
    }
    entry.startedAt = active.startedAt;
    active.status = 'skipped';
    active.endedAt = at;
    active.durationSeconds = stepTotals(active).total;
  } else {
    const prev = [...run.steps].reverse().find((x) => x.endedAt);
    const from = prev?.endedAt ?? at;
    entry.startedAt = from;
    entry.segments.push({ kind: 'agent', startedAt: from });
  }
  run.steps.push(entry);
  return entry;
}

// A gap longer than the idle limit between two calls of a run: the first
// `limit` minutes stay agent time, the rest of the gap is idle (the agent was
// most likely waiting for the user between turns).
function markIdle(run, entry, at) {
  const limit = (run.idleMinutes ?? DEFAULT_IDLE_MINUTES) * 60000;
  const last = Date.parse(run.lastCallAt ?? run.updatedAt);
  const now = Date.parse(at);
  if (!limit || !Number.isFinite(last) || now - last <= limit) return;
  const open = entry?.segments.find((s) => !s.endedAt);
  if (open?.kind !== 'agent') return;
  const from = new Date(Math.max(last + limit, Date.parse(open.startedAt))).toISOString();
  open.endedAt = from;
  entry.segments.push({ kind: 'idle', startedAt: from, endedAt: at }, { kind: 'agent', startedAt: at });
}

function wrap(name, fn) {
  const schema = z.object(schemas[name]);
  return async (input) => {
    try {
      const parsed = schema.safeParse(input ?? {});
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => `${i.path.join('.') || '(input)'}: ${i.message}`).join('; ');
        return { ok: false, error: 'invalid_input', message: msg };
      }
      return await fn(parsed.data);
    } catch (e) {
      const known = e instanceof ToolError || e instanceof WorkflowError || e?.code === 'unknown_run';
      return { ok: false, error: known ? e.code : 'internal_error', message: String(e?.message ?? e) };
    }
  };
}

export function createTools({ pluginRoot, env = process.env, deps = {} }) {
  const home = agentflowHome(env);
  const runsDir = path.join(home, 'runs');
  const now = () => (deps.now ? deps.now() : new Date());
  const iso = () => now().toISOString();
  const store = new RunStore(runsDir, { now });
  const version = readVersion(pluginRoot);
  function remember(run, entry) {
    const line = pushJournal(run, entry);
    try { appendRunLog(path.join(runsDir, run.project, `${run.id}.log`), line); } catch { /* the run file still has the line */ }
  }
  let board = null; // kept for the life of the process while we own it
  // Claude Code loads subagent files at session start. Once this process (one
  // agent session) wrote them, no tier is loaded for any later run it starts.
  let wroteAgentsThisProcess = false;

  async function boardUrl(settings, warnings, tool) {
    if (board?.owner) return board.url;
    try {
      const ensure = deps.ensureBoard ?? ensureDetachedBoard;
      const port = Number(settings?.options?.port) || 8787;
      const cursor = tool === 'cursor' ? { open: () => {} } : {};
      board = await ensure({
        basePort: port, range: 10, runsDir, webDir: path.join(pluginRoot, 'dist', 'web'),
        home, pluginRoot, env, version, ...cursor,
      });
      return board.url;
    } catch (e) {
      warnings.push({ message: `board not started: ${e?.message ?? e}` });
      return board?.url ?? null;
    }
  }

  // Load a running run and apply fn(run, at) under update; finished runs are
  // refused. Each handler marks idle time on the entry it works on.
  function mutate(runId, fn) {
    const [project, id] = parseRunId(runId);
    let out;
    store.update(project, id, (run) => {
      if (run.status !== 'running') throw new ToolError('run_finished', `run already finished (${run.status})`);
      const at = iso();
      out = fn(run, at);
      run.lastCallAt = at;
    });
    return out;
  }

  // Sent back with every flow_event so the agent always knows where the flow stands.
  function reminder(run, at, type) {
    const entry = activeEntry(run);
    const out = { current_step: run.currentStep, step_started_at: entry?.startedAt ?? null, expected_next: expectedNext(run) };
    if (run.iteration) out.iteration = run.iteration;
    const stale = (run.staleMinutes ?? DEFAULT_STALE_MINUTES) * 60000;
    if ((type === 'note' || type === 'deviation') && entry && Date.parse(at) - Date.parse(entry.startedAt) > stale) {
      const minutes = Math.round((Date.parse(at) - Date.parse(entry.startedAt)) / 60000);
      out.warning = `note does not advance the flow: ${run.currentStep} has been open for ${minutes} min. Report it with ${out.expected_next} once it is done.`;
    }
    return out;
  }

  function startIteration(run, data, at, str) {
    refuseStopped(run);
    const name = redact(str(data.name)).trim().slice(0, 100);
    if (!name) throw new ToolError('invalid_input', 'iteration_start needs data.name');
    const from = run.flowSnapshot?.iterate_from;
    if (stepType(run, from) !== 'stage') throw new ToolError('no_iterations', 'this flow has no iterate_from stage, so it cannot run iterations');
    run.iterations ??= [];
    if (run.iterations.some((i) => i.name === name)) throw new ToolError('iteration_exists', `iteration ${name} was already started`);
    const cur = run.currentStep;
    const entry = activeEntry(run);
    let directive;
    if (stepType(run, cur) === 'end') {
      if (run.protocol === 2) {
        checkDelivery(home, run);
        resetIteration(run);
      }
      // Iterations decided only after the first pass: that pass gets a name too.
      const first = run.steps.findIndex((s) => s.id === from);
      if (!run.iterations.length && first >= 0) {
        const prev = isPlain(data.previous) ? data.previous : { name: data.previous };
        const prevName = redact(str(prev.name)).trim().slice(0, 100) || '1';
        if (prevName === name) throw new ToolError('iteration_exists', `data.previous names the new iteration ${name}`);
        for (const s of run.steps.slice(first)) s.iteration ??= prevName;
        const prevBranch = prev.branch !== undefined && prev.branch !== null ? redact(str(prev.branch)).slice(0, 300) : undefined;
        run.iterations.push({ name: prevName, startedAt: run.steps[first].startedAt, ...(prevBranch ? { branch: prevBranch } : {}) });
      }
      delete run.iterationFrom;
      run.iteration = name;
      const res = restartAt(run.flowSnapshot, run.engine, from);
      run.engine = res.state;
      directive = adjustDirective(res.directive, run);
      if (directive.kind === 'stage') openStepEntry(run, directive, at);
      else run.currentStep = directive.step;
    } else if (!run.iterations.length && entry && remainingStages(run.flowSnapshot, cur, { includeDisabled: true }).includes(from)) {
      // First iteration, before or at iterate_from: stages from there on carry its name.
      run.iteration = name;
      if (cur === from) entry.iteration = name;
      else run.iterationFrom = from;
    } else {
      const left = pendingStages(run).map((s) => stageLabel(run, s)).join(', ') || 'none';
      const which = run.iteration ? `iteration ${run.iteration}` : 'the current pass';
      const naming = run.iterations.length ? '' : ' Pass data.previous: {name, branch} then to name the pass already done.';
      throw new ToolError('iteration_in_progress', `finish ${which} first. Remaining stages: ${left}. Report each with flow_step (done or skipped), then start the next iteration at the end directive.${naming}`);
    }
    const branch = data.branch !== undefined && data.branch !== null ? redact(str(data.branch)).slice(0, 300) : undefined;
    run.iterations.push({ name, startedAt: at, ...(branch ? { branch } : {}) });
    remember(run, { at, kind: 'iteration_start', step: run.currentStep, text: branch ? `${name} (${branch})` : name });
    return { ok: true, ...(directive ? { directive } : {}), ...reminder(run, at) };
  }

  const flow_start = async (input) => {
    const { skill, project_dir: projectDir, task } = input;
    const tool = input.tool.startsWith('cursor') ? 'cursor' : input.tool === 'claude-desktop' ? 'claude-code' : input.tool;
    const title = redact(input.title);
    if (!fs.existsSync(path.join(pluginRoot, 'skills', skill, 'flow.yaml'))) {
      throw new ToolError('unknown_skill', `unknown skill: ${skill}`);
    }
    let cfg;
    try {
      cfg = loadConfig({ pluginRoot, projectDir, skill, tool, env });
    } catch (e) {
      throw new ToolError('config_error', e.message);
    }
    const warnings = [...cfg.warnings];
    const publish = input.publish && cfg.settings.publish?.enabled !== false && cfg.flow.steps.pull_request?.enabled !== false;
    if (input.protocol === 2) cfg.flow = guardedFlow(cfg.flow, publish);

    try {
      store.prune(Number(cfg.settings?.options?.retention_days) || 60, now().getTime());
    } catch (e) {
      warnings.push({ message: `old runs not pruned: ${e?.message ?? e}` });
    }

    let reload = false;
    const agentsLoaded = { high: false, mid: false, low: false };
    if (AGENT_TOOLS.includes(tool)) {
      try {
        const gen = deps.generateAgents ?? realGenerateAgents;
        const res = gen({ tool, agentsDir: path.join(toolDirs(env)[tool], 'agents'), models: cfg.models });
        reload = res.written.length > 0;
        if (reload) wroteAgentsThisProcess = true;
        const skippedTiers = new Set();
        for (const s of res.skipped ?? []) {
          warnings.push({ message: `subagent file not overwritten (${s.reason})`, path: s.file });
          const m = /agentflow-(high|mid|low)\.md$/.exec(s.file ?? '');
          if (m) skippedTiers.add(m[1]);
        }
        if (!wroteAgentsThisProcess) for (const t of TIERS) agentsLoaded[t] = !skippedTiers.has(t) && cfg.models[t] !== 'inherit';
        if (tool === 'cursor' && TIERS.every((t) => cfg.models[t] === 'inherit')) {
          warnings.push({ message: 'cursor model tiers are inherit; stages run in the main session until tools.cursor.models is set in ~/.agentflow/settings.yaml' });
        }
      } catch (e) {
        warnings.push({ message: `subagent files not generated: ${e?.message ?? e}` });
      }
    } else {
      warnings.push({ message: `subagent files are not generated for tool ${tool} in this version; all stages run in the main session` });
    }

    const url = await boardUrl(cfg.settings, warnings, tool);

    const projectRoot = sharedProjectRoot(projectDir);
    const memory = input.protocol === 2 ? readMemory(home, projectSlug(projectRoot), task || title, input.retry_id) : undefined;
    const created = store.create({ skill, title, tool, projectDir, projectRoot, flowSnapshot: cfg.flow });
    const staging = path.resolve(home, 'staging', created.project, created.id);
    if (input.protocol === 2) fs.mkdirSync(staging, { recursive: true });
    const at = iso();
    let directive;
    const opts = cfg.settings?.options ?? {};
    store.update(created.project, created.id, (run) => {
      run.client = input.tool;
      run.protocol = input.protocol;
      if (memory?.retry) run.retryId = memory.retry.id;
      run.publish = publish;
      run.maxParallel = cfg.settings.agents?.max_parallel ?? 3;
      run.idleMinutes = Number.isInteger(opts.idle_minutes) ? opts.idle_minutes : DEFAULT_IDLE_MINUTES;
      run.staleMinutes = Number.isInteger(opts.stale_after_minutes) ? opts.stale_after_minutes : DEFAULT_STALE_MINUTES;
      run.lastCallAt = at;
      run.models = { high: cfg.models.high, mid: cfg.models.mid, low: cfg.models.low };
      run.agentsLoaded = agentsLoaded;
      if (task !== undefined) run.task = redact(task);
      run.engine = initialState(cfg.flow);
      directive = adjustDirective(firstStage(cfg.flow), run);
      if (directive.kind === 'stage') openStepEntry(run, directive, at);
      else run.currentStep = directive.step;
      remember(run, { at, kind: 'start', step: directive.step, text: title });
    });

    const stages = Object.entries(cfg.flow.steps).map(([step, s]) => ({ step, title: s.title, type: s.type, enabled: s.enabled !== false }));
    return {
      ok: true,
      run_id: `${created.project}/${created.id}`,
      ...(input.protocol === 2 ? {
        memory, staging_dir: staging, publish, max_parallel: cfg.settings.agents?.max_parallel ?? 3,
        cli: path.join(pluginRoot, 'dist', 'cli', 'agentflow.js'),
      } : {}),
      project: created.project,
      board_url: url,
      ...(tool === 'cursor' && url ? { open_board: 'Open board_url in the IDE browser now, before Context. Do not wait for the user to click. If it already shows this URL, do not open a second tab.' } : {}),
      directive,
      stages,
      agents_reload_needed: reload,
      warnings,
    };
  };

  const flow_step = async (input) => {
    return mutate(input.run_id, (run, at) => {
      refuseStopped(run);
      if (run.protocol === 2) validateStep(home, run, input);
      if (stepType(run, input.step) !== 'stage') {
        const ids = Object.keys(run.flowSnapshot?.steps ?? {}).filter((id) => stepType(run, id) === 'stage');
        throw new ToolError('unknown_step', `${input.step} is not a stage of this flow. Expected: ${expectedNext(run) ?? 'none'}. Stage ids: ${ids.join(', ')}`);
      }
      const iteration = input.iteration === undefined ? undefined : redact(input.iteration).trim();
      if (iteration === '') throw new ToolError('invalid_input', 'iteration must not be blank');
      if (iteration !== undefined && iteration !== run.iteration) {
        throw new ToolError('iteration_mismatch', `the active iteration is ${run.iteration ?? 'none'}; flow_step iteration must match it. Start ${iteration} with flow_event type=iteration_start`);
      }
      let entry = findEntry(run, input.step);
      if (!entry) entry = deviationEntry(run, input.step, at);
      markIdle(run, entry, at);
      endOpenSegment(entry, at);
      entry.status = input.status;
      entry.endedAt = at;
      entry.durationSeconds = round1((Date.parse(at) - Date.parse(entry.startedAt)) / 1000);
      if (input.files) entry.files.push(...input.files.map((f) => ({ path: f.path, change: f.change })));
      if (input.commands) entry.commands.push(...input.commands.map(redact));
      if (input.model_used !== undefined) entry.modelUsed = redact(input.model_used);
      if (input.summary !== undefined) entry.summary = redact(input.summary);

      const report = { step: input.step, status: input.status, durationSeconds: entry.durationSeconds };
      if (input.vars) report.vars = redactVars(input.vars);
      if (report.vars) entry.vars = report.vars;
      const res = nextStage(run.flowSnapshot, run.engine, report);
      run.engine = res.state;
      entry.gateDecisions.push(...res.gateDecisions);
      if (res.deviation) run.deviations.push({ ...res.deviation, at });

      const directive = adjustDirective(res.directive, run);
      const out = { ok: true, directive, attempt: directive.attempt ?? null, gate_decisions: res.gateDecisions };
      if (res.deviation) out.deviation = res.deviation;
      if (directive.kind === 'stage') {
        openStepEntry(run, directive, at);
      } else {
        // End node reached: the run stays 'running' until flow_finish.
        run.currentStep = directive.step;
        run.steps.push({
          id: directive.step, title: directive.title, status: directive.notify ? 'stopped' : 'done',
          startedAt: at, endedAt: at, durationSeconds: 0,
          ...iterationTag(run, directive.step),
          ...emptyLists(),
        });
        if (directive.notify) out.stop = { title: directive.title, notify: true };
      }
      remember(run, {
        at, kind: 'step', step: input.step, status: input.status, next: directive.step,
        ...(input.summary !== undefined ? { text: redact(input.summary) } : {}),
      });
      return out;
    });
  };

  const flow_goal = async input => mutate(input.run_id, (run, at) => {
    defineGoal(run, input, at);
    remember(run, { at, kind: 'goal', step: run.currentStep, text: run.goal.title });
    return { ok: true, ...reminder(run, at) };
  });
  const flow_evidence = async input => mutate(input.run_id, (run, at) => {
    const item = addEvidence(home, run, input, at);
    remember(run, { at, kind: 'evidence', step: run.currentStep, text: item.label });
    return { ok: true, path: item.path, ...reminder(run, at) };
  });
  const flow_event = async (input) => {
    const data = input.data ?? {};
    const str = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v));
    const list = (arr, single) => (Array.isArray(arr) ? arr.map(str) : single !== undefined ? [str(single)] : []);
    return mutate(input.run_id, (run, at) => {
      const entry = activeEntry(run);
      markIdle(run, entry, at);
      if (input.type === 'iteration_start') return startIteration(run, data, at, str);
      if (agentEvents.includes(input.type)) {
        const agent = trackAgent(run, input.type, data, at);
        remember(run, { at, kind: input.type, step: agent.step, text: agent.id + ' ' + agent.role });
        return { ok: true, ...reminder(run, at) };
      }
      if (input.type === 'project_memory') {
        if (run.protocol !== 2 || (run.memoryEvents?.length ?? 0) >= 20) throw new WorkflowError('Memory unavailable or limit reached');
        const event = parseMemoryEvent(data);
        (run.memoryEvents ??= []).push(event);
        remember(run, { at, kind: input.type, step: run.currentStep, text: event.kind });
        return {ok:true, ...reminder(run, at)};
      }
      if (input.type === 'criterion_status') {
        const c = run.goal?.criteria.find(item => item.id === data.id);
        if (!c || !['in_progress','failed','blocked'].includes(data.status)) throw new WorkflowError('Invalid criterion or status');
        c.status = data.status;
        return { ok: true, ...reminder(run, at) };
      }
      if (input.type === 'deviation') {
        const reason = redact(str(data.reason ?? data.text));
        run.deviations.push({ at, step: run.currentStep, reason });
        remember(run, { at, kind: 'deviation', step: run.currentStep, text: reason });
        return { ok: true, ...reminder(run, at, input.type) };
      }
      if (input.type === 'note') {
        const note = { at, text: redact(str(data.text ?? data.note)) };
        if (entry) (entry.notes ??= []).push(note);
        else (run.notes ??= []).push(note);
        remember(run, { at, kind: 'note', step: run.currentStep, text: note.text });
        return { ok: true, ...reminder(run, at, input.type) };
      }
      if (!entry) throw new ToolError('no_active_step', 'no stage is running in this run');
      if (input.type === 'question') {
        startSegment(entry, 'waiting_answer', undefined, at);
        for (const q of list(data.questions, data.question ?? data.text)) entry.questions.push({ text: redact(q), askedAt: at });
      } else if (input.type === 'answer') {
        startSegment(entry, 'agent', undefined, at);
        const answers = list(data.answers, data.answer ?? data.text);
        let i = 0;
        for (const q of entry.questions) {
          if (q.answeredAt) continue;
          q.answeredAt = at;
          if (i < answers.length) q.answer = redact(answers[i]);
          i++;
        }
      } else if (input.type === 'approval_wait') {
        startSegment(entry, 'waiting_approval', redact(str(data.command)), at);
      } else if (input.type === 'approval_done') {
        const open = entry.segments.find((s) => !s.endedAt);
        const waiting = open?.kind === 'waiting_approval' ? open : null;
        const waitSeconds = waiting ? round1((Date.parse(at) - Date.parse(waiting.startedAt)) / 1000) : 0;
        startSegment(entry, 'agent', undefined, at);
        const command = data.command !== undefined ? redact(str(data.command)) : (waiting?.detail ?? '');
        entry.approvals.push({ command, waitSeconds });
      }
      const asked = input.type === 'question' ? list(data.questions, data.question ?? data.text)[0] : '';
      const answered = input.type === 'answer' ? list(data.answers, data.answer ?? data.text)[0] : '';
      const text = input.type === 'question' ? redact(asked)
        : input.type === 'answer' ? redact(answered)
          : input.type === 'approval_wait' || input.type === 'approval_done' ? redact(str(data.command)) : '';
      remember(run, { at, kind: input.type, step: run.currentStep, ...(text ? { text } : {}) });
      return { ok: true, ...reminder(run, at, input.type) };
    });
  };

  const flow_finish = async (input) => {
    const result = mutate(input.run_id, (run, at) => {
      if (input.status === 'done') refuseStopped(run);
      if (run.protocol === 2 && input.status === 'done') {
        if (stepType(run, run.currentStep) !== 'end' || input.remaining) throw new WorkflowError('Finish all required stages');
        checkDelivery(home, run);
      }
      markIdle(run, activeEntry(run), at);
      // The flow ends at an end directive. A stage still open was never
      // reported: finishing as done would show it, and the stages after it, as
      // done when nobody said so.
      const pending = pendingStages(run);
      if (pending.length && input.status === 'done' && !input.remaining) {
        const [cur, ...rest] = pending;
        throw new ToolError('flow_incomplete', `the flow is not finished: the current stage ${stageLabel(run, cur)} was not reported. `
          + `Remaining stages: ${rest.length ? rest.map((s) => stageLabel(run, s)).join(', ') : 'none'}. `
          + 'Report each with flow_step (done or skipped), or finish with status failed/aborted.');
      }
      const closeAs = pending.length && input.remaining ? input.remaining : input.status;
      for (const s of run.steps) {
        if (s.status !== 'running') continue;
        endOpenSegment(s, at);
        s.status = closeAs;
        s.endedAt = at;
        s.durationSeconds = round1((Date.parse(at) - Date.parse(s.startedAt)) / 1000);
      }
      if (input.remaining) {
        for (const id of pending.slice(1)) {
          run.steps.push({
            id, title: run.flowSnapshot.steps[id].title, status: input.remaining,
            startedAt: at, endedAt: at, durationSeconds: 0, ...iterationTag(run, id), ...emptyLists(),
          });
        }
      }
      run.status = input.status;
      run.currentStep = null;
      run.finishedAt = at;
      if (input.summary !== undefined) run.summary = redact(input.summary);
      if (input.unfixed) run.unfixed = input.unfixed.map(redact);
      const endEntry = [...run.steps].reverse().find((s) => run.flowSnapshot?.steps?.[s.id]?.type === 'end');
      if (endEntry && run.summary) endEntry.summary = run.summary;
      remember(run, { at, kind: 'finish', status: input.status, ...(run.summary ? { text: run.summary } : {}) });
      if (run.protocol !== 2) return {};
      for (const agent of run.agents ?? []) {
        if (!agent.endedAt) Object.assign(agent, { status: 'cancelled', endedAt: at });
      }
      run.memory = saveMemory(home, run);
      run.memoryChanges = run.memory.changes;
      run.retrospective = retrospective(run);
      if (run.steps.some(step => step.id === 'impl')) run.report = finalizeReport(home, run);
      return { memory: run.memory, report: run.report, pr: run.pr, retrospective: run.retrospective };
    });
    return { ok: true, board_url: board?.url ?? null, ...result };
  };

  const flow_status = async (input) => {
    const [project, id] = parseRunId(input.run_id);
    const run = store.get(project, id);
    if (!run) throw new ToolError('unknown_run', `unknown run: ${input.run_id}`);
    // Latest status of every stage, in the active iteration when there is one.
    const scope = run.steps.filter((s) => !s.iteration || !run.iteration || s.iteration === run.iteration);
    const latest = new Map(scope.map((s) => [s.id, s.status]));
    const stages = Object.entries(run.flowSnapshot?.steps ?? {})
      .filter(([, s]) => s.type === 'stage')
      .map(([step, s]) => ({ step, title: s.title, status: s.enabled === false ? 'disabled' : (latest.get(step) ?? 'pending') }));
    return {
      ok: true,
      status: run.status,
      ...(run.protocol === 2 ? { memory: run.memory, retry_id: run.retryId, goal: run.goal, agents: run.agents, pr: run.pr, report: run.report,
        staging_dir: path.resolve(home, 'staging', project, id), cli: path.join(pluginRoot, 'dist', 'cli', 'agentflow.js'),
        publish: run.publish, evidence: run.evidence, retrospective: run.retrospective } : {}),
      current: run.currentStep,
      ...(run.iteration ? { iteration: run.iteration } : {}),
      expected_next: expectedNext(run),
      pending: pendingStages(run),
      stages,
      steps: run.steps.map((s) => ({
        step: s.id, status: s.status, attempt: s.attempt, ...(s.iteration ? { iteration: s.iteration } : {}), totals: stepTotals(s),
      })),
    };
  };

  return {
    flow_goal: wrap('flow_goal', flow_goal),
    flow_evidence: wrap('flow_evidence', flow_evidence),
    flow_start: wrap('flow_start', flow_start),
    flow_step: wrap('flow_step', flow_step),
    flow_event: wrap('flow_event', flow_event),
    flow_finish: wrap('flow_finish', flow_finish),
    flow_status: wrap('flow_status', flow_status),
  };
}
