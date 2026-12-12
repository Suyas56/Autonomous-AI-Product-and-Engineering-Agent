import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// An independent two-commit repository keeps the developer's index and working branch intact.
export function review(workspace: string, file: string, original: string, result: string) {
  const cwd = workspace + '-review';
  mkdirSync(path.join(cwd, 'src'), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'core.autocrlf=false', '-c', 'user.name=ResolveOS', '-c', 'user.email=review@resolveos.local', ...args],
      {
        cwd,
        windowsHide: true,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        },
      },
    ).trim();
  git('init', '-q', '-b', 'base');
  for (const [content, message] of [
    [original, 'Snapshot before change'],
    [result, 'Validated proposal'],
  ] as const) {
    if (content === result) git('switch', '-q', '-c', 'review');
    writeFileSync(path.join(cwd, file), content);
    git('add', '--', file);
    git('commit', '-qm', message);
  }
  return { branch: 'review', commit: git('rev-parse', 'HEAD'), diff: git('diff', 'base', 'review') };
}
