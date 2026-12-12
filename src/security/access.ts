import { AuthorizationError, type Actor } from './actors.ts';
import type { Workflow } from '../state/store.ts';
import { mkdirSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function visible(w: Workflow, actor: Actor) {
  return w.requestedBy === actor.id || actor.role !== 'requester';
}
export function access(w: Workflow, actor: Actor, operation: string) {
  if (
    !visible(w, actor) ||
    (['run', 'answer', 'settle', 'reopen'].includes(operation) &&
      w.requestedBy !== actor.id &&
      !['product_manager', 'administrator'].includes(actor.role))
  )
    throw new AuthorizationError('forbidden', 'Case access denied');
}
export class Busy extends Error {}
// Short synchronous acquisition, released in finally. The OS enforces exclusive creation across CLI and API.
export function lock(dir: string, id: string): () => void {
  if (!/^(wf_[a-f0-9]{8}|sandbox|evaluation)$/.test(id)) throw new Error('Invalid lock id');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, id + '.lock');
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const pid = Number(readFileSync(file, 'utf8'));
    if (pid > 0)
      try {
        process.kill(pid, 0);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
          unlinkSync(file);
          return lock(dir, id);
        }
      }
    throw new Busy('Operation in progress');
  }
  return () => unlinkSync(file);
}
