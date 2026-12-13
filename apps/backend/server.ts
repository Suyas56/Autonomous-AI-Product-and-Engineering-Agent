import { cases as scenarioFixtures } from '../../evaluations/cases.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { perspectives, tourSessions, chargeAttempt } from './tour.ts';
import { deliverReminders } from '../../src/product/reminders.ts';
import { publishReview } from '../../src/tools/github.ts';
import { reconcile } from '../../src/tools/collections.ts';
import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { loadConfig, type AppConfig } from '../../src/config.ts';
import { ensureActors } from '../../src/cli.ts';
import { accounts } from '../../src/security/accounts.ts';
import { AuthorizationError, getActor } from '../../src/security/actors.ts';
import { access, visible, lock, Busy } from '../../src/security/access.ts';
import { openEngineDatabase } from '../../src/db/database.ts';
import { createLLMProvider, type LLMProvider } from '../../src/llm/index.ts';
import { OrgMemory } from '../../src/memory/org-memory.ts';
import { createToolRegistry, sha256 } from '../../src/tools/registry.ts';
import { Orchestrator } from '../../src/agent/orchestrator.ts';
import { ProductService } from '../../src/product/product.ts';
import { generatePrd, writeDraft, structuredDraft } from '../../src/prd/generate.ts';
import { commands, intake, evaluation, login, register } from './contract.ts';

export function snapshot(agent: Orchestrator, p: ProductService, id: string) {
  const s = agent.store;
  return {
    githubEnabled: Boolean(process.env.RESOLVEOS_GITHUB_REPO && process.env.RESOLVEOS_GITHUB_TOKEN),
    workflow: s.getWorkflow(id),
    messages: s.listMessages(id, 500),
    questions: s.listQuestions(id),
    facts: s.listFacts(id, false),
    missing: s.listMissing(id),
    hypotheses: s.listHypotheses(id),
    classifications: s.listClassifications(id),
    evidence: s.listEvidence(id),
    decisions: s.listDecisions(id),
    patches: s.listPatches(id),
    approvals: s.listApprovals(id),
    requirements: p.requirements(id),
    conflicts: s.listConflicts(id),
    tickets: p.listTickets(id),
    followups: p.followups(id),
    review: p.prdReview(id),
    draft: p.prdVersions(id).length ? structuredDraft(p.prdVersions(id).at(-1)!) : null,
    resolution: p.latestResolution(id),
    audit: agent.audit.list(id),
    integrity: agent.audit.verify(),
    prds: p.prdVersions(id).map(({ version, sha256: hash, markdownPath, createdAt }) => {
      const markdown = existsSync(markdownPath) ? readFileSync(markdownPath, 'utf8') : null;
      return { version, createdAt, sha256: hash, markdown, intact: markdown !== null && sha256(markdown) === hash };
    }),
  };
}
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new HttpError(415, 'Expected application/json');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) throw new HttpError(413, 'Body exceeds 32 KiB');
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new HttpError(400, 'Malformed JSON');
  }
}
export function server(
  config: AppConfig = loadConfig(),
  provider?: LLMProvider,
  mode?: { guided: Record<string, string> } | { rehearsal: ReturnType<typeof createServer> },
) {
  const db = openEngineDatabase(config.dbPath);
  ensureActors(db, path.join(config.rootDir, 'data'));
  const memory = new OrgMemory(db);
  memory.index([config.knowledgeDir, path.join(config.sandboxRoot, 'policies')]);
  const tour = mode && 'rehearsal' in mode ? mode.rehearsal : undefined;
  const acting = new AsyncLocalStorage<string>();
  const charge = tour
    ? () => {
        const identity = acting.getStore();
        if (!identity) throw Error('Provider requires an authenticated session');
        chargeAttempt(db, a.audit, identity);
      }
    : undefined;
  const llm =
    provider ??
    ({
      name: 'live',
      complete: (request) => createLLMProvider(config, charge).complete(request),
    } satisfies LLMProvider);
  const a = new Orchestrator({ config, db, llm, tools: createToolRegistry(memory) });
  const members = accounts(db, a.audit);
  const guide = mode && 'guided' in mode ? tourSessions(db, a.audit, mode.guided) : null;
  const s = a.store,
    p = new ProductService(db, s, a.audit, config.sandboxRoot);
  const counts = new Map<string, number>();
  let minute = 0;
  let evaluating: string | null = null;
  const app = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    const ok = (data: unknown) => send(200, { data });
    const limit = (key: string, n: number) => {
      if (Math.floor(Date.now() / 60000) !== minute) {
        minute = Math.floor(Date.now() / 60000);
        counts.clear();
      }
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.get(key)! > n) throw new HttpError(429, 'Retry next minute');
    };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const route = url.pathname;
      if (tour && route.startsWith('/api/tour/')) {
        req.url = '/api/' + route.slice('/api/tour/'.length) + url.search;
        tour.emit('request', req, res);
        return;
      }
      if (route === '/api/demo' && req.method === 'GET') return ok({ enabled: Boolean(tour) });
      if (req.method === 'GET' && route === '/healthz') {
        db.prepare('SELECT 1 FROM workflows LIMIT 1').get();
        const ready = existsSync(path.join(config.sandboxRoot, 'data/collections.db'));
        return send(ready ? 200 : 503, { ready });
      }
      if (
        req.method === 'GET' &&
        ['/', '/console.js', '/workspace.js', '/views.js', '/console.css', '/tour.js'].includes(route)
      ) {
        const file = route === '/' ? 'index.html' : route.slice(1);
        const content = readFileSync(path.join(import.meta.dirname, '../frontend', file));
        res.writeHead(200, {
          'Content-Type':
            (route === '/' ? 'text/html' : route.endsWith('js') ? 'text/javascript' : 'text/css') + '; charset=utf-8',
        });
        res.end(content);
        return;
      }
      limit(req.socket.remoteAddress ?? '', 240);
      const bearer = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (guide && req.method === 'POST') {
        limit('tour', 20);
        if (route === '/api/start') {
          z.strictObject({}).parse(await body(req));
          return ok(guide.start());
        }
        if (!guide.resolve(bearer)) throw new AuthorizationError('unauthenticated', 'Tour expired');
        if (route === '/api/switch') return ok(guide.switch(bearer!, await body(req)));
        if (route === '/api/logout') {
          guide.logout(bearer!);
          return ok({});
        }
        throw new HttpError(403, 'The guided tour is read-only.');
      }
      if (
        (tour || process.env.RESOLVEOS_DEMO_ONLY === '1') &&
        req.method === 'POST' &&
        ['/api/login', '/api/register', '/api/invite', '/api/evaluations'].includes(route)
      )
        throw new HttpError(403, 'This isolated demo only accepts demo credentials.');
      if (req.method === 'POST' && (route === '/api/login' || route === '/api/register')) {
        limit('auth:' + req.socket.remoteAddress, 8);
        const input = await body(req);
        if (route === '/api/register') {
          const x = register.parse(input);
          return ok(await members.register(x.email, x.password, x.invitation));
        }
        const x = login.parse(input);
        return ok(await members.login(x.email, x.password));
      }
      const actor = guide ? guide.resolve(bearer) : members.resolve(bearer);
      if (!actor) throw new AuthorizationError('unauthenticated', 'Valid bearer token required');
      const match = /^\/api\/cases\/(wf_[a-f0-9]{8})(?:\/([a-z]+))?$/.exec(route);
      const id = match?.[1],
        op = match?.[2];
      if (id) {
        if (!db.prepare('SELECT id FROM workflows WHERE id=?').get(id)) throw new HttpError(404, 'Case not found');
        access(s.getWorkflow(id), actor, op ?? 'read');
      }
      if (req.method === 'GET') {
        if (route === '/api/collections') {
          limit('collections', 12);
          const release = lock(config.workspaceDir, 'sandbox');
          try {
            return ok(await reconcile(config.sandboxRoot));
          } catch {
            throw new HttpError(503, 'Unable to measure dashboard. Check seed data and runner.');
          } finally {
            release();
          }
        }
        if (route === '/api/workspace') {
          const cases = s
            .listWorkflows()
            .filter((w) => visible(w, actor))
            .reverse()
            .map((w) => {
              const review = p.prdReview(w.id);
              return {
                ...w,
                scenario: mode ? scenarioFixtures.slice(0, 5).findIndex((c) => c[1] === w.problem) : -1,
                review,
                approval: s.pendingApproval(w.id),
                questions: s.listQuestions(w.id).filter((q) => q.status === 'open'),
                tickets: p.listTickets(w.id),
                followups: p.pendingFollowups(w.id),
                conflicts: s.listConflicts(w.id, true),
                requirements: p
                  .requirements(w.id)
                  .filter(
                    (r, idx, all) => r.status === 'draft' && all.findLastIndex((other) => other.key === r.key) === idx,
                  ),
                resolution: p.latestResolution(w.id)?.status,
                events: a.audit
                  .list(w.id)
                  .filter((e) =>
                    [
                      'workflow.created',
                      'workflow.completed',
                      'approval.requested',
                      'workflow.escalated',
                      'patch.validated',
                      'ticket.created',
                      'reminder.sent',
                      'github.review',
                      'question.asked',
                      'prd.versioned',
                      'prd.approved',
                      'resolution.confirmed',
                      'conflict.opened',
                      'resolution.reopened',
                    ].includes(e.type),
                  )
                  .slice(-5)
                  .map(({ seq, type, createdAt }) => ({ seq, type, createdAt })),
              };
            });
          return ok({
            cases,
            policies: db.prepare('SELECT id,title,body FROM org_memory ORDER BY title').all(),
            integrity: a.audit.verify(),
          });
        }
        if (route === '/api/me') return ok(guide ? { ...actor, perspectives } : tour ? { ...actor, rehearsal: true } : actor);
        if (route === '/api/contract')
          return ok(
            Object.fromEntries(
              Object.entries({ intake, evaluation, login, register, ...commands }).map(([k, v]) => [
                k,
                z.toJSONSchema(v, { io: 'input' }),
              ]),
            ),
          );
        if (route === '/api/cases') return ok(s.listWorkflows().filter((w) => visible(w, actor)));
        if (id && !op) return ok(snapshot(a, p, id));
        if (route === '/api/knowledge')
          return ok(memory.search(z.string().trim().min(2).max(300).parse(url.searchParams.get('q'))));
        if (route === '/api/audit')
          return ok({
            integrity: a.audit.verify(),
            events: actor.role === 'administrator' ? a.audit.list() : undefined,
          });
        if (route === '/api/evaluations/status') return ok({ running: evaluating });
        if (route === '/api/evaluations')
          return ok(
            ['engine', 'live'].map((suite) => {
              const file = path.join(config.rootDir, 'evaluations', suite + '.json');
              return { suite, results: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null };
            }),
          );
      }
      if (req.method !== 'POST') throw new HttpError(404, 'Unknown route');
      if (tour) {
        acting.enterWith(actor.id);
        if (route === '/api/cases' && s.listWorkflows().length >= 13)
          throw new HttpError(
            429,
            'Eight additional demo cases have been created. Use the standard workspace for more.',
          );
        if (op === 'answer' && id && s.listMessages(id, 500).filter((m) => m.role === 'user').length >= 21)
          throw new HttpError(429, 'This demo case has reached its reply limit.');
      }
      limit(actor.id, 24);
      const input = await body(req);
      if (route === '/api/invite') {
        z.strictObject({}).parse(input);
        return ok(members.invite(actor));
      }
      if (route === '/api/logout') {
        z.strictObject({}).parse(input);
        members.logout(bearer!);
        return ok({ signedOut: true });
      }
      if (route === '/api/evaluations') {
        if (actor.role !== 'administrator')
          throw new AuthorizationError('forbidden', 'Only administrators can run live evaluations');
        if (!config.llm.apiKey || !config.llm.model) throw new HttpError(503, 'Live provider is not configured');
        const { name } = evaluation.parse(input);
        limit('evaluations', 2);
        const release = lock(config.workspaceDir, 'evaluation');
        evaluating = name;
        a.audit.append(null, 'evaluation.started', { name, actorId: actor.id });
        void import('../../evaluations/run.ts')
          .then((m) => m.evaluate([name]))
          .then(() => {
            a.audit.append(null, 'evaluation.finished', { name, actorId: actor.id });
          })
          .catch(() => a.audit.append(null, 'evaluation.failed', { name, actorId: actor.id }))
          .finally(() => {
            evaluating = null;
            release();
          });
        return send(202, { data: { name } });
      }
      if (route === '/api/cases') {
        const result = s.transaction(() => a.submit(intake.parse(input).problem, actor));
        if (!result.duplicate) {
          const unlock = lock(config.workspaceDir, result.workflow.id);
          void a
            .run(result.workflow.id)
            .catch(() => a.escalate(result.workflow.id, 'Agent interrupted'))
            .finally(unlock);
        }
        return send(202, { data: result });
      }
      if (!id || !op || !Object.hasOwn(commands, op)) throw new HttpError(404, 'Unknown operation');
      const unlock = lock(config.workspaceDir, id);
      try {
        const c = commands;
        const parse = <T extends z.ZodType>(schema: T): z.output<T> => schema.parse(input);
        commands[op as keyof typeof commands].parse(input);
        a.audit.append(id, 'api.request', { actorId: actor.id, operation: op });
        switch (op) {
          case 'answer':
            a.answer(id, parse(c.answer).text, actor);
            break;
          case 'run':
            parse(c.run);
            break;
          case 'pullrequest': {
            const { approvalId } = parse(c.pullrequest);
            const repo = process.env.RESOLVEOS_GITHUB_REPO,
              token = process.env.RESOLVEOS_GITHUB_TOKEN;
            if (!repo || !token) throw new HttpError(503, 'GitHub integration is disabled');
            const release = lock(config.workspaceDir, 'sandbox');
            try {
              const { approval, patch, content } = a.reviewCandidate(id, approvalId, actor);
              const validation = patch.validation as { ok: boolean; passed: number; failed: number };
              if (
                !validation.ok ||
                validation.passed !== 8 ||
                validation.failed !== 0 ||
                patch.targetFile !== 'src/aggregate.ts'
              )
                throw new HttpError(409, 'A fully validated aggregate is required');
              if (!a.audit.list(id).some((e) => e.type === 'github.review' && e.payload.approvalId === approvalId)) {
                const result = await publishReview(
                  { repo, token },
                  {
                    caseId: id,
                    file: patch.targetFile,
                    content,
                    baseHash: patch.baseSha256,
                    digest: approval.patchSha256,
                  },
                ).catch((err) => {
                  const reason = /^GitHub HTTP \d+$/.test(err.message)
                    ? err.message
                    : 'Check GitHub permissions, base file and review branch';
                  throw new HttpError(409, reason);
                });
                a.audit.append(id, 'github.review', { actorId: actor.id, approvalId, patchId: patch.id, ...result });
              }
            } finally {
              release();
            }
            break;
          }
          case 'approve':
          case 'reject': {
            const x = parse(c.approve);
            const release = lock(config.workspaceDir, 'sandbox');
            try {
              if (op === 'approve') await a.approve(id, x.approvalId, actor, x.note);
              else a.reject(id, x.approvalId, actor, x.note);
            } finally {
              release();
            }
            break;
          }
          case 'prd': {
            parse(c.prd);
            const r = await generatePrd(id, { llm, config, store: s });
            if (!r.ok) throw new HttpError(422, r.errors.join(', '));
            p.recordPrdVersion(
              id,
              {
                jsonPath: r.jsonPath,
                markdownPath: r.markdownPath,
                sha256: sha256(readFileSync(r.markdownPath, 'utf8')),
              },
              actor,
            );
            break;
          }
          case 'reviseprd': {
            const x = parse(c.reviseprd);
            const current = p.prdReview(id);
            if (
              actor.id !== s.getWorkflow(id).requestedBy &&
              !['administrator', 'product_manager'].includes(actor.role)
            )
              throw new AuthorizationError('forbidden', 'Product owner or requester required');
            if (!current?.intact || current.changed || current.version !== x.version || current.sha256 !== x.sha256)
              throw new AuthorizationError('stale', 'Refresh or regenerate the current draft');
            const draft = structuredDraft(p.prdVersions(id).at(-1)!);
            if (!draft) throw new HttpError(409, 'No matching structured draft');
            p.recordPrdVersion(
              id,
              writeDraft(config, id, {
                ...draft,
                problem: x.problem,
                metrics: x.metrics,
                acceptanceCriteria: x.acceptance,
              }),
              actor,
            );
            break;
          }
          case 'reviewprd': {
            const x = parse(c.reviewprd);
            p.reviewDocument(id, x.version, x.sha256, actor, x.ticketId);
            break;
          }
          case 'requirement':
            p.addRequirement(id, parse(c.requirement), actor);
            break;
          case 'sign': {
            const x = parse(c.sign);
            p.approveRequirement(id, x.key, x.version, actor);
            break;
          }
          case 'conflict': {
            const x = parse(c.conflict);
            p.flagContradiction(id, x.keyA, x.keyB, x.description, actor);
            break;
          }
          case 'settle': {
            const x = parse(c.settle);
            if (s.getConflict(id, x.conflictId)?.status !== 'open') throw new HttpError(409, 'No open conflict');
            s.addMessage(id, 'user', x.conflictId + ' decision: ' + x.text);
            s.resolveConflict(id, x.conflictId);
            s.bumpVersion(id);
            a.audit.append(id, 'conflict.resolved', { actorId: actor.id, ...x });
            break;
          }
          case 'ticket': {
            const x = parse(c.ticket);
            if (!getActor(db, x.owner)) throw new HttpError(400, 'Unknown owner');
            p.createTicket(id, x, actor);
            break;
          }
          case 'status': {
            const x = parse(c.status);
            p.setTicketStatus(id, x.ticketId, x.status, actor);
            break;
          }
          case 'followup': {
            const x = parse(c.followup);
            p.addFollowup(id, x.text, x.dueAt ?? null, actor);
            break;
          }
          case 'done':
            p.completeFollowup(id, parse(c.done).followupId, actor);
            break;
          case 'update':
            p.requesterUpdate(id, parse(c.update).text, actor);
            break;
          case 'resolve': {
            const x = parse(c.resolve);
            const release = lock(config.workspaceDir, 'sandbox');
            try {
              await p.validateResolution(id, actor, x.observation);
            } finally {
              release();
            }
            break;
          }
          case 'confirm':
            parse(c.confirm);
            p.confirmResolution(id, actor);
            break;
          case 'reopen':
            p.reopen(id, parse(c.reopen).reason, actor);
            break;
        }
        if (['answer', 'run', 'approve', 'reject'].includes(op)) await a.run(id);
        return ok(snapshot(a, p, id));
      } finally {
        unlock();
      }
    } catch (err) {
      if (err instanceof AuthorizationError)
        return send(
          err.code === 'unauthenticated' ? 401 : ['forbidden', 'self_approval'].includes(err.code) ? 403 : 409,
          { error: { code: err.code, message: err.message } },
        );
      if (err instanceof z.ZodError)
        return send(400, {
          error: {
            code: 'invalid_input',
            message: err.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', '),
          },
        });
      const status =
        err instanceof HttpError
          ? err.status
          : err instanceof Busy
            ? 409
            : err instanceof Error && err.message.startsWith('Provider')
              ? 503
              : 409;
      const safe =
        err instanceof HttpError ||
        err instanceof Busy ||
        (err instanceof Error &&
          /^(ticket |only |workflow |no pending|requirement |Unknown blocker|Provider |reopen |LLM_)/.test(
            err.message,
          ));
      return send(status, {
        error: {
          code: err instanceof Busy ? 'busy' : 'http_' + status,
          message: safe
            ? (err as Error).message
            : 'Operation could not complete. Check case state and server configuration.',
        },
      });
    }
  });
  if (tour) app.once('close', () => tour.emit('close'));
  const delegated = guide || provider ? undefined : process.env.RESOLVEOS_REMINDER_TOKEN;
  if (delegated) {
    const tick = () => {
      try {
        deliverReminders(a, p, config.workspaceDir, delegated);
      } catch {
        console.error('Reminder scan failed. Check delegated role and case state.');
      }
    };
    app.once('listening', tick);
    const timer = setInterval(tick, 60_000);
    timer.unref();
    app.once('close', () => clearInterval(timer));
  }
  app.on('close', () => db.close());
  return app;
}
if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4310);
  server().listen(port, process.env.HOST ?? '127.0.0.1', () => console.log('ResolveOS http://127.0.0.1:' + port));
}
