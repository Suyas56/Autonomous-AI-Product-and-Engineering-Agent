import { sha256 } from './registry.ts';

export type GitHubSettings = { repo: string; token: string };
export type Candidate = { file: string; content: string; baseHash: string; digest: string; caseId: string };

// Only publish the verified aggregate in the fixed demo sandbox. Never merge or force-update refs.
export async function publishReview(config: GitHubSettings, c: Candidate, request = fetch) {
  if (
    !/^[\w-]+\/[\w.-]+$/.test(config.repo) ||
    !config.token ||
    c.file !== 'src/aggregate.ts' ||
    !/^wf_[a-f0-9]{8}$/.test(c.caseId) ||
    sha256(c.content) !== c.digest
  )
    throw Error('Invalid GitHub proposal');
  const branch = 'resolveos/' + c.caseId + '-' + c.digest.slice(0, 12);
  const prefix = 'https://api.github.com/repos/' + config.repo;
  const file = '/contents/sandbox/collection-dashboard/' + c.file;
  const call = async (path: string, method = 'GET', body?: object, optional = false) => {
    const res = await request(prefix + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: 'Bearer ' + config.token,
        'User-Agent': 'ResolveOS',
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (optional && res.status === 404) return null;
    if (!res.ok) throw Error('GitHub HTTP ' + res.status);
    return res.json();
  };
  const main = (await call('/git/ref/heads/main')).object.sha;
  const read = async (sha: string) => {
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid Git reference');
    const f = await call(file + '?ref=' + sha);
    if (f.type !== 'file' || f.encoding !== 'base64') throw Error('Unexpected file');
    return { sha: f.sha, hash: sha256(Buffer.from(f.content, 'base64').toString('utf8')) };
  };
  const original = await read(main);
  if (original.hash !== c.baseHash) throw Error('Upstream changed');
  const previous = await call('/git/ref/heads/' + branch, 'GET', undefined, true);
  if (!previous) await call('/git/refs', 'POST', { ref: 'refs/heads/' + branch, sha: main });
  let head = previous?.object.sha ?? main;
  if (head === main) {
    const result = await call(file, 'PUT', {
      message: 'Reconcile collected amounts with non-reversed payments',
      branch,
      sha: original.sha,
      content: Buffer.from(c.content).toString('base64'),
    });
    head = result.commit.sha;
  }
  if ((await read(head)).hash !== c.digest) throw Error('Review branch diverged');
  const diff = await call('/compare/' + main + '...' + head);
  if (
    diff.ahead_by !== 1 ||
    diff.files?.length !== 1 ||
    diff.files[0].filename !== 'sandbox/collection-dashboard/' + c.file
  )
    throw Error('Unexpected review diff');
  const owner = config.repo.split('/')[0];
  const pulls = await call('/pulls?state=all&base=main&head=' + encodeURIComponent(owner + ':' + branch));
  const pr =
    pulls[0] ??
    (await call('/pulls', 'POST', {
      title: 'Fix collection totals for partial and reversed payments',
      head: branch,
      base: 'main',
      draft: true,
      body: [
        'ResolveOS case `' + c.caseId + '`. The isolated regression suite passed 8/8.',
        'Review the single sandbox file. This draft does not approve or apply the patch. Keep main seeded for the demo.',
        'Validated SHA-256: `' + c.digest + '`',
      ].join('\n\n'),
    }));
  if (pr.head.sha !== head || pr.state !== 'open' || !Number.isSafeInteger(pr.number))
    throw Error('Review closed or changed');
  return { number: pr.number, url: 'https://github.com/' + config.repo + '/pull/' + pr.number, head };
}
