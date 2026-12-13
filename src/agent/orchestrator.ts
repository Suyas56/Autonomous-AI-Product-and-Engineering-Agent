import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog } from '../audit/audit-log.ts';
import type { AppConfig } from '../config.ts';
import type { LLMProvider } from '../llm/types.ts';
import { AuthorizationError, type Actor } from '../security/actors.ts';
import { loadGovernance, ownershipFor, type OwnershipRule } from '../security/governance.ts';
import { authorizeFinish, authorizePatch, authorizeToolCall } from '../policy/policy.ts';
import type { AgentDecision } from '../schemas/decision.ts';
import { WorkflowStore, type Workflow } from '../state/store.ts';
import { sha256, validateToolOutput, type ToolRegistry } from '../tools/registry.ts';
import { patchTarget, applyEdits, applyApprovedPatch, validatePatchInShadow } from '../tools/patch.ts';
import { buildSystemPrompt } from './prompts.ts';
import { buildContext } from './context.ts';
import { planStep } from './planner.ts';

export type StepOutcome =
  | { kind: 'ok' }
  | { kind: 'failed'; reason: string }
  | { kind: 'paused'; status: Workflow['status'] }
  | { kind: 'done' };

/** Normalised request text, hashed. Equal requests (modulo case and whitespace) share a fingerprint. */
export function requestFingerprint(problem: string): string {
  return createHash('sha256').update(problem.trim().replace(/\s+/g, ' ').toLowerCase()).digest('hex');
}

export interface OrchestratorDeps {
  config: AppConfig;
  db: DatabaseSync;
  llm: LLMProvider;
  tools: ToolRegistry;
}

/**
 * Drives one workflow through plan -> validate -> apply state -> execute action.
 * Every side effect goes through the store and the audit log. The model's output reaches
 * the world only through the gates in policy/ and tools/.
 */
export class Orchestrator {
  readonly store: WorkflowStore;
  readonly audit: AuditLog;
  private readonly deps: OrchestratorDeps;
  private readonly systemPrompt: string;
  private readonly governance: OwnershipRule[];

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
    this.store = new WorkflowStore(deps.db);
    this.audit = new AuditLog(deps.db);
    this.systemPrompt = buildSystemPrompt(deps.tools);
    this.governance = loadGovernance(deps.config.sandboxRoot);
  }

  /** Starts a workflow. The actor (if any) is recorded as the requester. */
  start(problem: string, actor: Actor | null = null): Workflow {
    const fingerprint = requestFingerprint(problem);
    const wf = this.store.createWorkflow(problem, { requestedBy: actor?.id ?? null, fingerprint });
    this.store.addMessage(wf.id, 'user', problem);
    this.audit.append(wf.id, 'workflow.created', { problem, requestedBy: actor?.id ?? null, fingerprint });
    return wf;
  }

  /**
   * Intake for a new request. A request whose normalised text matches an open workflow is coalesced
   * into that workflow instead of creating a second one.
   */
  submit(problem: string, actor: Actor | null = null): { workflow: Workflow; duplicate: boolean } {
    const fingerprint=requestFingerprint(problem);
    const existing = actor?.role==='requester'
      ? this.store.listWorkflows().find(w=>w.requestedBy===actor.id && w.fingerprint===fingerprint && w.status!=='completed')
      : this.store.findByFingerprint(fingerprint);
    if (existing && (existing.requestedBy === (actor?.id ?? null) || (actor && actor.role !== 'requester'))) {
      this.audit.append(existing.id, 'workflow.duplicate_submitted', { requestedBy: actor?.id ?? null });
      return { workflow: existing, duplicate: true };
    }
    return { workflow: this.start(problem, actor), duplicate: false };
  }

  /** A human reply. Answers open questions and resumes a workflow that was waiting for one. */
  answer(workflowId: string, text: string, actor: Actor | null = null): Workflow {
    const wf = this.store.getWorkflow(workflowId);
    if (wf.status !== 'awaiting_user') throw new Error(`workflow ${workflowId} is not waiting for an answer (status ${wf.status})`);
    this.store.addMessage(workflowId, 'user', text);
    this.store.answerOpenQuestions(workflowId);
    this.store.updateWorkflow(workflowId, { status: 'running' });
    this.audit.append(workflowId, 'user.answered', { length: text.length, actorId: actor?.id ?? null });
    return this.store.getWorkflow(workflowId);
  }

  /** Runs planning steps until the workflow pauses, completes or escalates. Bounded by maxSteps. */
  async run(workflowId: string): Promise<Workflow> {
    for (;;) {
      const wf = this.store.getWorkflow(workflowId);
      if (wf.status !== 'running') return wf;
      await this.step(workflowId);
    }
  }

  async step(workflowId: string): Promise<StepOutcome> {
    const { config } = this.deps;
    const wf = this.store.getWorkflow(workflowId);
    if (wf.status !== 'running') throw new Error(`workflow ${workflowId} is not running (status ${wf.status})`);
    if (wf.step >= config.limits.maxSteps) {
      this.escalate(workflowId, `step budget exhausted (${config.limits.maxSteps})`);
      return { kind: 'paused', status: 'escalated' };
    }

    const stepNo = wf.step + 1;
    this.store.updateWorkflow(workflowId, { step: stepNo, inFlight: `step-${stepNo}` });
    this.audit.append(workflowId, 'step.started', { step: stepNo });

    try {
      const plan = await planStep(workflowId, stepNo, {
        llm: this.deps.llm,
        store: this.store,
        tools: this.deps.tools,
        config,
        systemPrompt: this.systemPrompt,
        contextFor: (id) => buildContext(id, this.store),
      });
      if (!plan.ok && plan.errors.some(message => /^LLM call failed: (Provider |LLM_API_KEY |LLM_MODEL )/.test(message))) {
        const reason=plan.errors.join('; ');
        this.audit.append(workflowId, 'step.failed', {step:stepNo,reason});
        this.escalate(workflowId,reason);
        return {kind:'paused', status:'escalated'};
      }
      if (!plan.ok) return this.fail(workflowId, stepNo, `no valid decision after ${plan.attempts} attempt(s): ${plan.errors.join('; ')}`);

      this.store.transaction(() => this.applyStateUpdates(workflowId, plan.decision));
      this.audit.append(workflowId, 'decision.accepted', { step: stepNo, action: plan.decision.action.type, attempts: plan.attempts, rationale:plan.decision.rationale, evidenceIds:plan.decision.evidenceIds });

      const outcome = await this.execute(workflowId, plan.decision);
      const snap = this.snapshot(workflowId);
      this.store.addCheckpoint(workflowId, stepNo, this.store.getWorkflow(workflowId).status, snap, sha256(JSON.stringify(snap)));
      if (outcome.kind === 'failed') return this.fail(workflowId, stepNo, outcome.reason);
      this.store.updateWorkflow(workflowId, { consecutiveFailures: 0 });
      this.audit.append(workflowId, 'step.completed', { step: stepNo, action: plan.decision.action.type });
      return outcome;
    } catch (error) {
      return this.fail(workflowId,stepNo,(error as Error).message);
    } finally {
      this.store.updateWorkflow(workflowId, { inFlight: null });
    }
  }

  /**
   * Human decision on a pending patch. The actor is authenticated by the caller; authorization
   * (role, self-approval, replay, version, patch hash) is enforced here, on the server side.
   * Approved patches are applied to the real sandbox and re-tested.
   */
  reviewCandidate(workflowId: string, approvalId: string, actor: Actor | null) {
    const { config } = this.deps;
    const approval = this.authorizeDecision(workflowId, approvalId, actor, 'approve');
    const patch = this.store.getPatch(workflowId, approval.patchId);
    const original = readFileSync(patchTarget(config.sandboxRoot,patch.targetFile),'utf8');
    const proposed = applyEdits(original, patch.edits);
    const request=this.audit.list(workflowId).find(e=>e.type==='patch.proposed' && e.payload.patchId===patch.id);
    if(request?.payload.targetFile!==patch.targetFile || patch.status!=='validated')
      this.denyDecision(workflowId,approvalId,actor!,'hash_mismatch','Patch path or validation state changed');
    if (ownershipFor(patch.targetFile,loadGovernance(config.sandboxRoot)).requiredRole !== actor!.role ||
        this.store.listConflicts(workflowId,true).length || sha256(original) !== patch.baseSha256)
      this.denyDecision(workflowId,approvalId,actor!,'stale','Ownership, target or conflicts changed');
    if (!proposed.ok || sha256(proposed.content) !== approval.patchSha256 || !patch.resultSha256 || patch.resultSha256 !== approval.patchSha256) {
      this.denyDecision(workflowId, approvalId, actor!, 'hash_mismatch', 'patch no longer matches the hash that was validated');
    }
    if (!proposed.ok) throw Error('Invalid candidate');
    return { approval, patch, content: proposed.content };
  }

  async approve(workflowId: string, approvalId: string, actor: Actor | null, note: string | null = null): Promise<Workflow> {
    const {config} = this.deps;
    const {approval,patch} = this.reviewCandidate(workflowId,approvalId,actor);
    this.store.decideApproval(workflowId, approvalId, 'approved', actor!, note);
    this.audit.append(workflowId, 'approval.approved', { approvalId, patchId: patch.id, actorId: actor!.id, role: actor!.role, patchSha256: approval.patchSha256 });

    const result = await applyApprovedPatch({
      sandboxRoot: config.sandboxRoot,
      targetFile: patch.targetFile,
      edits: patch.edits,
      baseSha256: patch.baseSha256,
      resultSha256: approval.patchSha256,
      testEnv: this.testEnv(),
    });
    const validation = { shadow:patch.validation, output:result.tests?.output, applyStatus: result.status, error: result.error ?? null, passed: result.tests?.passed ?? null, failed: result.tests?.failed ?? null };
    if (result.status === 'applied' || result.status === 'already_applied') {
      this.store.consumeApproval(workflowId, approvalId);
      this.store.updatePatch(workflowId, patch.id, { status: 'applied', validation });
      this.store.updateWorkflow(workflowId, { status: 'running', consecutiveFailures: 0 });
      this.audit.append(workflowId, 'patch.applied', { patchId: patch.id, status: result.status });
    } else if (result.status === 'stale') {
      this.store.consumeApproval(workflowId, approvalId);
      this.store.updatePatch(workflowId, patch.id, { status: 'stale', validation });
      this.escalate(workflowId, `approved patch ${patch.id} is stale: ${result.error ?? 'target changed'}`);
    } else {
      this.store.consumeApproval(workflowId, approvalId);
      this.store.updatePatch(workflowId, patch.id, { status: 'failed_validation', validation });
      this.escalate(workflowId, `approved patch ${patch.id} failed on the real sandbox: ${result.error ?? 'unknown error'}`);
    }
    return this.store.getWorkflow(workflowId);
  }

  reject(workflowId: string, approvalId: string, actor: Actor | null, note: string | null = null): Workflow {
    const approval = this.authorizeDecision(workflowId, approvalId, actor, 'reject');
    this.store.decideApproval(workflowId, approvalId, 'rejected', actor!, note);
    this.store.consumeApproval(workflowId, approvalId);
    this.store.updatePatch(workflowId, approval.patchId, { status: 'rejected' });
    this.store.updateWorkflow(workflowId, { status: 'running' });
    this.store.addMessage(workflowId, 'system', `patch ${approval.patchId} rejected by ${actor!.id}${note ? `: ${note}` : ''}`);
    this.audit.append(workflowId, 'approval.rejected', { approvalId, patchId: approval.patchId, actorId: actor!.id, role: actor!.role });
    return this.store.getWorkflow(workflowId);
  }

  escalate(workflowId: string, reason: string): void {
    this.store.updateWorkflow(workflowId, { status: 'escalated', escalationReason: reason });
    this.store.addMessage(workflowId, 'system', `escalated: ${reason}`);
    this.audit.append(workflowId, 'workflow.escalated', { reason });
  }

  // ---- internals -------------------------------------------------------------

  /**
   * Server-side gate for every approval decision. Checks, in order: authentication, approval still
   * pending and unconsumed (replay), workflow still awaiting approval (stale), workflow version
   * unchanged since the patch was validated (stale), actor is not the requester (self-approval),
   * actor holds the role the patch's ownership domain requires (forbidden).
   * Every denial is audited before the error is thrown.
   */
  private authorizeDecision(workflowId: string, approvalId: string, actor: Actor | null, verb: 'approve' | 'reject') {
    if (!actor) throw new AuthorizationError('unauthenticated', 'a decision requires an authenticated actor');
    const wf = this.store.getWorkflow(workflowId);
    const approval = this.store.getApproval(workflowId, approvalId);
    if (approval.status !== 'pending' || approval.consumedAt) {
      this.denyDecision(workflowId, approvalId, actor, 'replay', `approval ${approvalId} is ${approval.status}${approval.consumedAt ? ' and consumed' : ''}`);
    }
    if (wf.status !== 'awaiting_approval') {
      this.denyDecision(workflowId, approvalId, actor, 'stale', `workflow ${workflowId} is not awaiting approval (status ${wf.status})`);
    }
    if (approval.workflowVersion !== wf.version) {
      this.store.expireApproval(workflowId, approvalId);
      this.store.updateWorkflow(workflowId, { status: 'running' });
      this.denyDecision(workflowId, approvalId, actor, 'stale', `workflow changed after approval ${approvalId} was requested; approval expired`);
    }
    if (wf.requestedBy && actor.id === wf.requestedBy) {
      this.denyDecision(workflowId, approvalId, actor, 'self_approval', `${actor.id} requested this workflow and cannot ${verb} it`);
    }
    if (actor.role !== approval.requiredRole) {
      this.denyDecision(workflowId, approvalId, actor, 'forbidden', `${verb} requires role ${approval.requiredRole}; ${actor.id} has ${actor.role}`);
    }
    return approval;
  }

  private denyDecision(workflowId: string, approvalId: string, actor: Actor, code: AuthorizationError['code'], message: string): never {
    this.audit.append(workflowId, 'approval.denied', { approvalId, actorId: actor.id, role: actor.role, code, reason: message });
    throw new AuthorizationError(code, message);
  }

  /** Extra environment for the regression suite, driven by failure-injection config. */
  private testEnv(): Record<string, string> {
    return this.deps.config.injection.testFailure ? { COLLECTION_INJECT_FAILURE: '1' } : {};
  }

  private fail(workflowId: string, stepNo: number, reason: string): StepOutcome {
    const wf = this.store.getWorkflow(workflowId);
    const failures = wf.consecutiveFailures + 1;
    this.store.updateWorkflow(workflowId, { consecutiveFailures: failures });
    this.store.addMessage(workflowId, 'system', `step ${stepNo} failed: ${reason}`);
    this.audit.append(workflowId, 'step.failed', { step: stepNo, reason, consecutiveFailures: failures });
    if (failures >= this.deps.config.limits.maxConsecutiveFailures) {
      this.escalate(workflowId, `${failures} consecutive failures; last: ${reason}`);
    }
    return { kind: 'failed', reason };
  }

  /** Writes everything the decision says about state. Runs inside one transaction. */
  private applyStateUpdates(workflowId: string, d: AgentDecision): void {
    const { store } = this;
    store.bumpVersion(workflowId);
    for (const cid of d.resolveConflicts) store.resolveConflict(workflowId, cid);

    if(d.conflict && !store.listConflicts(workflowId,true).some(c=>c.factKey===d.conflict!.key)){
      const c=store.addConflict(workflowId,{factKey:d.conflict.key,factIds:[],description:d.conflict.positions.join(' / ')});
      this.audit.append(workflowId,'conflict.opened',{conflictId:c.id,factKey:c.factKey});
    }
    for (const f of d.facts) {
      const conflictingIds: string[] = [];
      for (const old of store.listFacts(workflowId).filter((x) => x.key === f.key)) {
        if (old.value === f.value && old.stakeholder === f.stakeholder) continue;
        const differentStakeholders = old.stakeholder !== null && f.stakeholder !== null && old.stakeholder !== f.stakeholder;
        if (differentStakeholders) conflictingIds.push(old.id);
        else store.supersedeFact(workflowId, old.id);
      }
      const created = store.addFact(workflowId, { key: f.key, value: f.value, stakeholder: f.stakeholder, source: f.source, evidenceIds: f.evidenceIds });
      if (conflictingIds.length > 0) {
        // Two stakeholders disagree on the same key. Both facts stay active until a human settles it.
        const c = store.addConflict(workflowId, {
          factKey: f.key,
          factIds: [...conflictingIds, created.id],
          description: `${f.key}: stakeholders disagree (${f.stakeholder ?? 'unknown'} says "${f.value}")`,
        });
        this.audit.append(workflowId, 'conflict.opened', { conflictId: c.id, factKey: f.key });
      }
      this.audit.append(workflowId, 'fact.recorded', { factId: created.id, key: f.key, source: f.source });
    }

    store.replaceMissing(workflowId, d.missing);

    for (const h of d.hypotheses) {
      const saved = store.upsertHypothesis(workflowId, { id: h.id, statement: h.statement, status: h.status, confidence: h.confidence, evidenceIds: h.evidenceIds });
      this.audit.append(workflowId, 'hypothesis.updated', { hypothesisId: saved.id, status: saved.status });
    }

    if (d.classification) {
      store.addClassification(workflowId, d.classification);
      store.updateWorkflow(workflowId, { classificationLabel: d.classification.label });
    }
  }

  private async execute(workflowId: string, d: AgentDecision): Promise<StepOutcome> {
    const action = d.action;
    switch (action.type) {
      case 'update_state':
        return { kind: 'ok' };

      case 'escalate':
        this.escalate(workflowId, action.reason);
        return { kind: 'paused', status: 'escalated' };

      case 'ask_user': {
        // Redundant-question prevention: a field already asked, or already known as an active fact, is not asked again.
        const known = new Set([
          ...this.store.listQuestions(workflowId).map((q) => q.field),
          ...this.store.listFacts(workflowId).map((f) => f.key),
        ]);
        const normalize=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,'');
        const asked=new Set(this.store.listQuestions(workflowId).map(q=>normalize(q.text)));
        const redundant:string[]=[];
        const fresh=action.questions.filter(q=>{
          if(known.has(q.field)||asked.has(normalize(q.text))){redundant.push(q.field);return false;}
          asked.add(normalize(q.text));known.add(q.field);return true;
        });
        if (redundant.length > 0) this.audit.append(workflowId, 'question.redundant', { fields: redundant });
        if (fresh.length === 0) return { kind: 'ok' };

        for (const q of fresh) {
          this.store.addQuestion(workflowId, { field: q.field, text: q.text, fingerprint: q.field });
        }
        const text = fresh.map((q) => `- ${q.text}`).join('\n');
        this.store.addMessage(workflowId, 'assistant', `I need answers before continuing:\n${text}`);
        this.store.updateWorkflow(workflowId, { status: 'awaiting_user' });
        this.audit.append(workflowId, 'question.asked', { fields: fresh.map((q) => q.field) });
        return { kind: 'paused', status: 'awaiting_user' };
      }

      case 'call_tool':
        return this.callTool(workflowId, action.tool, action.input);

      case 'propose_patch':
        return this.proposePatch(workflowId, d, action);

      case 'finish': {
        const last = this.store.listPatches(workflowId).at(-1);
        if (last && last.status !== 'applied') return {kind:'failed',reason:'Unverified repair. Revisit the failure or escalate.'};
        const verdict = authorizeFinish({
          openConflicts: this.store.listConflicts(workflowId, true).length,
          openQuestions: this.store.listQuestions(workflowId).filter((q) => q.status === 'open').length,
          pendingApproval: this.store.pendingApproval(workflowId) !== null,
        });
        if (!verdict.allowed) return { kind: 'failed', reason: `finish denied: ${verdict.reason}` };
        this.store.addMessage(workflowId, 'assistant', action.summary);
        this.store.updateWorkflow(workflowId, { status: 'completed' });
        this.audit.append(workflowId, 'workflow.completed', {});
        return { kind: 'done' };
      }
    }
  }

  private async callTool(workflowId: string, tool: string, input: Record<string, unknown>): Promise<StepOutcome> {
    const { tools, config } = this.deps;
    const callsSoFar = this.store.listEvidence(workflowId).filter((e) => e.tool === tool).length;
    const verdict = authorizeToolCall({ tool, exposedTools: tools.names(), callsSoFar, maxCalls: config.limits.maxCallsPerTool });
    if (!verdict.allowed) return { kind: 'failed', reason: verdict.reason };

    if (config.injection.unavailableTools.includes(tool)) {
      this.audit.append(workflowId, 'tool.unavailable', { tool, injected: true });
      return { kind: 'failed', reason: `tool ${tool} is unavailable (injected failure)` };
    }

    const checked = tools.validateInput(tool, input);
    if (!checked.ok) return { kind: 'failed', reason: checked.error };

    const def = tools.get(tool);
    if (!def) return { kind: 'failed', reason: `unknown tool "${tool}"` };
    let output;
    try {
      output = validateToolOutput(await def.run(checked.value, { workflowId, config, store: this.store }));
    } catch (err) {
      return { kind: 'failed', reason: `tool ${tool} error: ${(err as Error).message}` };
    }

    const ev = this.store.addEvidence(workflowId, {
      tool,
      input: checked.value,
      summary: output.summary,
      content: output.content,
      contentSha256: sha256(output.content),
    });
    this.store.addMessage(workflowId, 'tool', `[${ev.id}] ${tool}: ${output.summary}`);
    this.audit.append(workflowId, 'tool.called', { tool, evidenceId: ev.id, contentSha256: ev.contentSha256 });
    return { kind: 'ok' };
  }

  private async proposePatch(workflowId: string, d: AgentDecision, action: Extract<AgentDecision['action'], { type: 'propose_patch' }>): Promise<StepOutcome> {
    const { config } = this.deps;
    const wf = this.store.getWorkflow(workflowId);
    if(!this.store.listEvidence(workflowId).some(e=>e.tool==='run_tests' && /[1-9]\d* failed/.test(e.summary)))
      return {kind:'failed',reason:'Reproduce a failing regression with run_tests before proposing a patch'};
    if(this.store.listClassifications(workflowId).at(-1)?.kind==='compliance_restriction')
      return {kind:'failed',reason:'Compliance restrictions require human review, no code change'};
    const hyp = this.store.listHypotheses(workflowId).find((h) => h.id === action.hypothesisId);
    const verdict = authorizePatch({
      targetFile: action.targetFile,
      edits: action.edits,
      openConflicts: this.store.listConflicts(workflowId, true).length,
      patchAttempts: wf.patchAttempts,
      maxPatchAttempts: config.limits.maxPatchAttempts,
      hypothesisSupported: hyp?.status === 'supported',
    });
    if (!verdict.allowed) return { kind: 'failed', reason: verdict.reason };

    let targetAbs;
    let baseSha256: string;
    try {
      targetAbs = patchTarget(config.sandboxRoot, action.targetFile);
      baseSha256 = createHash('sha256').update(readFileSync(targetAbs)).digest('hex');
    } catch {
      return { kind: 'failed', reason: `patch target not readable: ${action.targetFile}` };
    }

    const patch = this.store.addPatch(workflowId, {
      hypothesisId: action.hypothesisId,
      targetFile: action.targetFile,
      edits: action.edits,
      summary: action.summary,
      baseSha256,
    });
    this.store.updateWorkflow(workflowId, { patchAttempts: wf.patchAttempts + 1 });
    this.audit.append(workflowId, 'patch.proposed', { patchId: patch.id, hypothesisId: action.hypothesisId, targetFile: action.targetFile });

    const ownership = ownershipFor(action.targetFile, this.governance);
    const shadow = await validatePatchInShadow({
      sandboxRoot: config.sandboxRoot,
      workspaceRoot: config.workspaceDir,
      workflowId,
      patchId: patch.id,
      targetFile: action.targetFile,
      edits: action.edits,
      testEnv: this.testEnv(),
    });
    const validation = {
      output: shadow.tests?.output, review:shadow.review,
      ok: shadow.ok,
      error: shadow.error ?? null,
      passed: shadow.tests?.passed ?? null,
      failed: shadow.tests?.failed ?? null,
      exitCode: shadow.tests?.exitCode ?? null,
    };
    this.store.updatePatch(workflowId, patch.id, {
      status: shadow.ok ? 'validated' : 'failed_validation',
      resultSha256: shadow.resultSha256 ?? null,
      validation,
    });
    this.audit.append(workflowId, 'patch.validated', { patchId: patch.id, ok: shadow.ok, error: shadow.error ?? null });

    if(!shadow.ok && wf.patchAttempts+1>=config.limits.maxPatchAttempts){
      this.escalate(workflowId,'Patch attempt limit reached. Last validation: '+shadow.error+'. Review the failed tests, evidence and hypotheses.');
      return {kind:'paused',status:'escalated'};
    }
    if (!shadow.ok) return { kind: 'failed', reason: `patch ${patch.id} failed validation: ${shadow.error ?? 'unknown'}` };

    const approval = this.store.addApproval(workflowId, {
      patchId: patch.id,
      requiredRole: ownership.requiredRole,
      patchSha256: shadow.resultSha256 ?? '',
      workflowVersion: wf.version,
    });
    this.store.addMessage(workflowId, 'assistant', `Proposed fix ${patch.id}: ${action.summary}. Waiting for approval ${approval.id}.`);
    this.store.updateWorkflow(workflowId, { status: 'awaiting_approval' });
    this.audit.append(workflowId, 'approval.requested', {
      approvalId: approval.id,
      patchId: patch.id,
      requiredRole: ownership.requiredRole,
      domain: ownership.domain,
      patchSha256: shadow.resultSha256 ?? null,
      rationale: d.rationale.slice(0, 200),
    });
    return { kind: 'paused', status: 'awaiting_approval' };
  }

  private snapshot(workflowId: string): Record<string, unknown> {
    return {
      facts: this.store.listFacts(workflowId).map((f) => `${f.id}:${f.key}`),
      hypotheses: this.store.listHypotheses(workflowId).map((h) => `${h.id}:${h.status}`),
      conflicts: this.store.listConflicts(workflowId, true).map((c) => c.id),
      patches: this.store.listPatches(workflowId).map((p) => `${p.id}:${p.status}`),
    };
  }
}
