import fs from 'node:fs';
import path from 'node:path';

const MAX_ROWS = 400;
const MAX_LINE = 2000;

export function journalLine(entry) {
  const parts = [entry.at, entry.kind];
  if (entry.step) parts.push(entry.step);
  if (entry.status) parts.push(entry.status);
  let line = parts.join(' ');
  if (entry.next) line += ` → ${entry.next}`;
  if (entry.text) line += `  ${String(entry.text).replace(/\s+/g, ' ').trim()}`;
  return line.slice(0, MAX_LINE);
}

export function pushJournal(run, entry) {
  const row = {
    at: entry.at,
    kind: entry.kind,
    ...(entry.step ? { step: entry.step } : {}),
    ...(entry.status ? { status: entry.status } : {}),
    ...(entry.next ? { next: entry.next } : {}),
    ...(entry.text ? { text: String(entry.text).replace(/\s+/g, ' ').trim().slice(0, MAX_LINE) } : {}),
  };
  (run.journal ??= []).push(row);
  if (run.journal.length > MAX_ROWS) run.journal.splice(0, run.journal.length - MAX_ROWS);
  return journalLine(row);
}

export function appendRunLog(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${line}\n`, 'utf8');
}
