import fs from 'node:fs';

// On Windows a rename onto a file that another process (the board) has open
// for reading fails briefly with EPERM/EACCES/EBUSY; retry those.
const RETRY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let counter = 0;

/** Write text to file via a temp file and rename, retrying transient rename failures. */
export function writeFileAtomic(file, text, { rename = fs.renameSync, sleep = sleepSync, attempts = 10, backoffMs = 20 } = {}) {
  const tmp = `${file}.${process.pid}.${++counter}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 1; ; i++) {
    try {
      rename(tmp, file);
      return;
    } catch (e) {
      if (!RETRY.has(e?.code) || i >= attempts) {
        try { fs.unlinkSync(tmp); } catch { /* already gone */ }
        throw e;
      }
      sleep(backoffMs);
    }
  }
}
