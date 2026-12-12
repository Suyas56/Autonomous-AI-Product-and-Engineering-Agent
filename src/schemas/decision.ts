import { z } from 'zod';

/**
 * The only shape the model may return for one planning step. The engine validates it
 * structurally here and semantically in agent/validate-decision.ts before anything is executed.
 */
export const FactUpdateSchema = z.object({
  key: z.string().min(2).max(80).regex(/^[a-z][a-z0-9_]*$/, 'use snake_case keys'),
  value: z.string().min(1).max(1000),
  source: z.enum(['user', 'evidence', 'inference']),
  stakeholder: z.string().min(1).max(80).nullable().default(null),
  evidenceIds: z.array(z.string()).max(10).default([]),
});

export const HypothesisUpdateSchema = z.object({
  id: z.string().regex(/^H\d+$/).nullable().default(null),
  statement: z.string().min(10).max(500),
  status: z.enum(['open', 'supported', 'refuted']),
  confidence: z.number().min(0).max(1),
  evidenceIds: z.array(z.string()).max(10).default([]),
});

export const MissingItemSchema = z.object({
  key: z.string().min(2).max(80),
  description: z.string().min(5).max(300),
});

/** Structured kinds. The model picks one from evidence; no keyword rule chooses it. */
export const CLASSIFICATION_KINDS = [
  'bug',
  'feature',
  'enhancement',
  'config_operational',
  'compliance_restriction',
  'duplicate',
  'needs_information',
] as const;

export const ClassificationSchema = z
  .object({
    label: z.string().min(3).max(120),
    kind: z.enum(CLASSIFICATION_KINDS).nullable().default(null),
    confidence: z.number().min(0).max(1),
    rationale: z.string().min(5).max(500),
    evidenceIds: z.array(z.string()).max(10).default([]),
  })
  .nullable()
  .default(null);

export const QuestionSchema = z.object({
  field: z.string().min(2).max(80).regex(/^[a-z][a-z0-9_]*$/, 'use snake_case field names'),
  text: z.string().min(10).max(400),
  purpose: z.string().min(5).max(200),
});

export const PatchEditSchema = z.object({
  search: z.string().min(1).max(4000),
  replace: z.string().max(4000),
});

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ask_user'), questions: z.array(QuestionSchema).min(1).max(3) }),
  z.object({ type: z.literal('call_tool'), tool: z.string().min(1).max(60), input: z.record(z.string(), z.unknown()) }),
  z.object({
    type: z.literal('propose_patch'),
    hypothesisId: z.string().regex(/^H\d+$/),
    targetFile: z.string().min(3).max(200),
    edits: z.array(PatchEditSchema).min(1).max(5),
    summary: z.string().min(10).max(500),
  }),
  z.object({ type: z.literal('update_state') }),
  z.object({ type: z.literal('escalate'), reason: z.string().min(10).max(500) }),
  z.object({ type: z.literal('finish'), summary: z.string().min(10).max(1000) }),
]);

export const AgentDecisionSchema = z.object({
  rationale: z.string().min(10).max(1500),
  evidenceIds: z.array(z.string()).max(20).default([]),
  classification: ClassificationSchema,
  conflict:z.object({key:z.string().min(2).max(80),positions:z.array(z.string().min(5).max(500)).min(2).max(5)}).nullable().default(null),
  /** Conflict ids the latest human answer settles. The engine rejects this unless a user reply came after the conflict opened. */
  resolveConflicts: z.array(z.string().regex(/^C\d+$/)).max(5).default([]),
  facts: z.array(FactUpdateSchema).max(20).default([]),
  missing: z.array(MissingItemSchema).max(20).default([]),
  hypotheses: z.array(HypothesisUpdateSchema).max(10).default([]),
  action: ActionSchema,
});

export type AgentDecision = z.infer<typeof AgentDecisionSchema>;
export type DecisionAction = AgentDecision['action'];
export type FactUpdate = z.infer<typeof FactUpdateSchema>;
export type HypothesisUpdate = z.infer<typeof HypothesisUpdateSchema>;
export type QuestionProposal = z.infer<typeof QuestionSchema>;

/** Schema for the structured PRD the engine generates from workflow state. */
export const PrdSchema = z.object({
  title: z.string().min(5).max(160),
  problem: z.string().min(20).max(1500),
  goals: z.array(z.string().min(5)).min(1).max(8),
  nonGoals: z.array(z.string().min(5)).max(8),
  users: z.array(z.string().min(3)).min(1).max(5),
  requirements: z
    .array(
      z.object({
        id: z.string().regex(/^R\d+$/),
        statement: z.string().min(10),
        priority: z.enum(['must', 'should', 'could']),
        evidenceIds: z.array(z.string()).default([]),
      }),
    )
    .min(1)
    .max(15),
  acceptanceCriteria: z.array(z.string().min(10)).min(1).max(10),
  openQuestions: z.array(z.string().min(5)).max(10),
  metrics:z.array(z.string().min(5)).max(10).default([]),
  alternatives:z.array(z.string().min(5)).max(10).default([]),
  dependencies:z.array(z.string().min(3)).max(10).default([]),
  risks: z.array(z.string().min(5)).max(8),
});
export type Prd = z.infer<typeof PrdSchema>;
