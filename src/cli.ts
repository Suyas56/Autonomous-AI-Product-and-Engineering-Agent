#!/usr/bin/env node
/**
 * ResolveOS command line. State persists in the engine database between invocations.
 *
 * Identity: commands that act on a workflow read RESOLVEOS_TOKEN. The token resolves to one seeded actor
 * (see data/demo-tokens.json, written on first run). There is no identity argument to spoof.
 *
 *   npm run cli -- start "<problem statement>"   start a workflow as the token's actor and run it until it pauses
 *   npm run cli -- status <workflowId>
 *   npm run cli -- answer <workflowId> "<reply>" give a human answer and resume
 *   npm run cli -- run <workflowId>              continue a running workflow
 *   npm run cli -- approve <workflowId> <approvalId> [note]
 *   npm run cli -- reject <workflowId> <approvalId> [note]
 *   npm run cli -- prd <workflowId>              generate the PRD (json + markdown)
 *   npm run cli -- audit [workflowId]            list audit events; verifies the hash chain
 *   npm run cli -- product <workflowId>          requirements, tickets, follow-ups, resolutions, PRD versions
 *   npm run cli -- req-add <wf> <key> "<statement>" <acceptance;...> <metrics;...> <alternatives;...>
 *   npm run cli -- req-approve <wf> <key> <version>
 *   npm run cli -- ticket-add <wf> "<title>" [owner] [blockerIds,...]
 *   npm run cli -- ticket-status <wf> <ticketId> <status>
 *   npm run cli -- followup-add <wf> "<text>"  |  followup-done <wf> <followupId>
 *   npm run cli -- resolve <wf>                  validate the resolution (tests, approvals, tickets)
 *   npm run cli -- confirm <wf>                  requester accepts a validated resolution
 *   npm run cli -- reopen <wf> "<reason>"        reopen an unsuccessful resolution
 */
import {access,lock} from './security/access.ts';
import {randomBytes} from 'node:crypto';
import {hashToken,SEED_ACTORS} from './security/actors.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AuthorizationError, authenticate, seedActors, type Actor } from './security/actors.ts';
import { loadConfig } from './config.ts';
import { openEngineDatabase } from './db/database.ts';
import { createLLMProvider } from './llm/index.ts';
import type { LLMProvider, LLMRequest } from './llm/types.ts';
import { OrgMemory } from './memory/org-memory.ts';
import { createToolRegistry } from './tools/registry.ts';
import { Orchestrator } from './agent/orchestrator.ts';
import { WorkflowStore } from './state/store.ts';
import { generatePrd } from './prd/generate.ts';
import { createHash } from 'node:crypto';
import { ProductService } from './product/product.ts';

function usage(): never {
  console.error('usage: cli.ts <start|status|answer|run|approve|reject|prd|audit|product|req-add|req-approve|ticket-add|ticket-status|followup-add|followup-done|resolve|confirm|reopen> ...');
  process.exit(2);
}

/** Resolves RESOLVEOS_TOKEN to an actor. Missing or unknown tokens are refused before any state changes. */
function requireActor(db: Parameters<typeof authenticate>[0]): Actor {
  const actor = authenticate(db, process.env.RESOLVEOS_TOKEN);
  if (!actor) throw new AuthorizationError('unauthenticated', 'set RESOLVEOS_TOKEN to a seeded actor token (see data/demo-tokens.json)');
  return actor;
}

/** First run: seed the demo actors and record their tokens locally (data/ is gitignored). */
export function ensureActors(db: Parameters<typeof authenticate>[0], dataDir: string): void {
  const issued = seedActors(db);
  if (Object.keys(issued).length === 0) return;
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'demo-tokens.json');
  const existing = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  writeFileSync(file, JSON.stringify({ ...existing, ...issued }, null, 2), { mode: 0o600 });
  console.error(`seeded demo actors; tokens written to ${file}`);
}

function splitList(text: string): string[] {
  return text.split(';').map((t) => t.trim()).filter(Boolean);
}

function summarize(orch: Orchestrator, id: string): string {
  const wf = orch.store.getWorkflow(id);
  const lines = [`workflow ${wf.id}`, `status: ${wf.status}${wf.escalationReason ? ` (${wf.escalationReason})` : ''}`, `steps: ${wf.step}`];
  const pending = orch.store.pendingApproval(id);
  if (pending) lines.push(`pending approval: ${pending.id} for patch ${pending.patchId}`);
  const open = orch.store.listQuestions(id).filter((q) => q.status === 'open');
  for (const q of open) lines.push(`open question (${q.field}): ${q.text}`);
  return lines.join('\n');
}

function lazyProvider(make: () => LLMProvider): LLMProvider {
  let inner: LLMProvider | null = null;
  return {
    get name() {
      return inner?.name ?? 'lazy';
    },
    complete(request: LLMRequest) {
      inner ??= make();
      return inner.complete(request);
    },
  };
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) usage();
  const config = loadConfig();
  const db = openEngineDatabase(config.dbPath);
  ensureActors(db, path.join(config.rootDir, 'data'));
  const memory = new OrgMemory(db);
  memory.index([config.knowledgeDir, path.join(config.sandboxRoot, 'policies')]);
  // The provider is built on first use, so read-only commands (status, audit) work without an API key.
  const llm = lazyProvider(() => createLLMProvider(config));
  const orch = new Orchestrator({ config, db, llm, tools: createToolRegistry(memory) });
  const product = () => new ProductService(db, orch.store, orch.audit, config.sandboxRoot);
  const productSummary = (id: string) => {
    const svc = product();
    return {
      workflow: orch.store.getWorkflow(id).status,
      requirements: svc.currentRequirements(id),
      tickets: svc.listTickets(id),
      followups: svc.pendingFollowups(id),
      latestResolution: svc.latestResolution(id),
      prdVersions: svc.prdVersions(id),
    };
  };

  if(cmd==='rotate-demo'){
    if(process.env.NODE_ENV!=='development') throw new Error('Set NODE_ENV=development for local credential recovery');
    const tokens=Object.fromEntries(SEED_ACTORS.map(a=>[a.id,randomBytes(32).toString('hex')]));
    orch.store.transaction(()=>{
      for(const [id,token] of Object.entries(tokens)) db.prepare('UPDATE actors SET token_sha256=? WHERE id=?').run(hashToken(token),id);
      writeFileSync(path.join(config.rootDir,'data','demo-tokens.json'),JSON.stringify(tokens,null,2),{mode:0o600});
      orch.audit.append(null,'credentials.rotated',{source:'development console'});
    });
    return;
  }
  if(cmd==='audit' && !args[0] && !process.env.RESOLVEOS_TOKEN){
    const ok=orch.audit.verify().ok;
    console.log(ok?'audit chain: intact':'audit chain: BROKEN');
    if(!ok) process.exitCode=1;
    return;
  }
  const who=requireActor(db);
  if(cmd==='audit' && !args[0] && who.role!=='administrator') throw new AuthorizationError('forbidden','Global audit requires administrator');
  const target=cmd==='start'?undefined:args[0];
  if(target) access(orch.store.getWorkflow(target),who,cmd);
  const release=target && !['audit','product','status'].includes(cmd)?lock(config.workspaceDir,target):null;
  try {
  switch (cmd) {
    case 'start': {
      const problem = args.join(' ').trim();
      if (!problem) usage();
      const wf = orch.start(problem, requireActor(db));
      const unlock=lock(config.workspaceDir,wf.id);
      try { await orch.run(wf.id); } finally { unlock(); }
      console.log(summarize(orch, wf.id));
      return;
    }
    case 'status': {
      const [id] = args;
      if (!id) usage();
      console.log(summarize(orch, id));
      return;
    }
    case 'answer': {
      const [id, ...text] = args;
      if (!id || text.length === 0) usage();
      orch.answer(id, text.join(' '), requireActor(db));
      await orch.run(id);
      console.log(summarize(orch, id));
      return;
    }
    case 'run': {
      const [id] = args;
      if (!id) usage();
      await orch.run(id);
      console.log(summarize(orch, id));
      return;
    }
    case 'approve':
    case 'reject': {
      const [id, approvalId, ...note] = args;
      if (!id || !approvalId) usage();
      const actor = requireActor(db);
      if (cmd === 'approve') {
        const unlock=lock(config.workspaceDir,'sandbox');
        try { await orch.approve(id, approvalId, actor, note.join(' ') || null); } finally { unlock(); }
      } else {
        orch.reject(id, approvalId, actor, note.join(' ') || null);
      }
      await orch.run(id);
      console.log(summarize(orch, id));
      return;
    }
    case 'prd': {
      const [id] = args;
      if (!id) usage();
      const result = await generatePrd(id, { llm, store: new WorkflowStore(db), config });
      if (!result.ok) {
        console.error(`PRD rejected after ${result.attempts} attempt(s): ${result.errors.join('; ')}`);
        process.exitCode = 1;
        return;
      }
      const sha256 = createHash('sha256').update(readFileSync(result.markdownPath)).digest('hex');
      const version = product().recordPrdVersion(id, { jsonPath: result.jsonPath, markdownPath: result.markdownPath, sha256 },who);
      console.log(`PRD v${version.version}: ${result.markdownPath}\nJSON: ${result.jsonPath}\nsha256: ${sha256}`);
      return;
    }
    case 'product': {
      const [id] = args;
      if (!id) usage();
      console.log(JSON.stringify(productSummary(id), null, 2));
      return;
    }
    case 'req-add': {
      const [id, key, statement, acc, met, alt] = args;
      if (!id || !key || !statement || !acc || !met) usage();
      const req = product().addRequirement(id, { key, statement, acceptance: splitList(acc), metrics: splitList(met), alternatives: splitList(alt ?? '') }, requireActor(db));
      console.log(`requirement ${req.key} v${req.version} added as draft`);
      return;
    }
    case 'req-approve': {
      const [id, key, version] = args;
      if (!id || !key || !version) usage();
      const req = product().approveRequirement(id, key, Number(version), requireActor(db));
      console.log(`requirement ${req.key} v${req.version} approved by ${req.approvedBy}`);
      return;
    }
    case 'ticket-add': {
      const [id, title, owner, blockers] = args;
      if (!id || !title) usage();
      const t = product().createTicket(id, { title, owner: owner || null, blockedBy: blockers ? splitList(blockers) : [] }, requireActor(db));
      console.log(`ticket ${t.id} created (${t.status})`);
      return;
    }
    case 'ticket-status': {
      const [id, ticketId, status] = args;
      if (!id || !ticketId || !status) usage();
      const t = product().setTicketStatus(id, ticketId, status as import('./product/product.ts').TicketStatus, requireActor(db));
      console.log(`ticket ${t.id}: ${t.status}`);
      return;
    }
    case 'followup-add': {
      const [id, ...text] = args;
      if (!id || text.length === 0) usage();
      const f = product().addFollowup(id, text.join(' '), null, requireActor(db));
      console.log(`follow-up ${f.id} pending`);
      return;
    }
    case 'followup-done': {
      const [id, fid] = args;
      if (!id || !fid) usage();
      product().completeFollowup(id, fid, requireActor(db));
      console.log(`follow-up ${fid} done`);
      return;
    }
    case 'resolve': {
      const [id] = args;
      if (!id) usage();
      const unlock=lock(config.workspaceDir,'sandbox');
      let r;
      try{r=await product().validateResolution(id,requireActor(db),args.slice(1).join(' '));}finally{unlock();}
      console.log(JSON.stringify(r, null, 2));
      if (r.status !== 'validated') process.exitCode = 1;
      return;
    }
    case 'confirm': {
      const [id] = args;
      if (!id) usage();
      console.log(`resolution ${product().confirmResolution(id, requireActor(db)).status}`);
      return;
    }
    case 'reopen': {
      const [id, ...reason] = args;
      if (!id || reason.length === 0) usage();
      product().reopen(id, reason.join(' '), requireActor(db));
      console.log(summarize(orch, id));
      return;
    }
    case 'audit': {
      const [id] = args;
      const verdict = orch.audit.verify();
      for (const e of orch.audit.list(id)) console.log(`${e.seq} ${e.createdAt} ${e.type} ${JSON.stringify(e.payload)}`);
      console.log(verdict.ok ? 'audit chain: intact' : `audit chain: BROKEN at seq ${verdict.brokenAtSeq}`);
      if (!verdict.ok) process.exitCode = 1;
      return;
    }
    default:
      usage();
  }
  } finally {release?.();db.close();}
}

if(import.meta.main) main().catch((err: unknown) => {
  if (err instanceof AuthorizationError) console.error(`denied (${err.code}): ${err.message}`);
  else console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
