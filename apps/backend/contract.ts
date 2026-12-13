import { cases } from '../../evaluations/cases.ts';
import { z } from 'zod';
import { TICKET_STATUSES } from '../../src/product/product.ts';
const text = z.string().trim().min(1).max(4000);
const key = text.max(100);
const list = z.array(text.max(500)).max(12);
const empty = z.strictObject({});
const review = z.strictObject({ approvalId: key, note: text.optional() });
export const evaluation = z.strictObject({ name: z.enum(cases.map((c) => c[0])) });
export const login = z.strictObject({
  email: z.string().trim().toLowerCase().max(160).email(),
  password: z.string().min(12).max(160),
});
export const register = login.extend({
  invitation: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{48}$/),
});
export const intake = z.strictObject({ problem: text });
export const commands = {
  run: empty,
  answer: z.strictObject({ text }),
  pullrequest: z.strictObject({approvalId:key}),
  approve: review,
  reject: review,
  prd: empty,
  reviseprd: z.strictObject({
    version: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    problem: text.min(20),
    metrics: list.min(1),
    acceptance: list.min(1),
  }),
  reviewprd: z.strictObject({
    version: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    ticketId: key.optional(),
  }),
  requirement: z.strictObject({
    key,
    statement: text,
    acceptance: list.min(1),
    metrics: list.min(1),
    alternatives: list.default([]),
  }),
  sign: z.strictObject({ key, version: z.number().int().positive() }),
  conflict: z.strictObject({ keyA: key, keyB: key, description: text }),
  settle: z.strictObject({ conflictId: key, text }),
  ticket: z.strictObject({ title: text, owner: key, blockedBy: z.array(key).max(20).default([]) }),
  status: z.strictObject({ ticketId: key, status: z.enum(TICKET_STATUSES) }),
  followup: z.strictObject({ text, dueAt: z.iso.datetime().optional() }),
  done: z.strictObject({ followupId: key }),
  update: z.strictObject({ text }),
  resolve: z.strictObject({ observation: text.optional() }),
  confirm: empty,
  reopen: z.strictObject({ reason: text }),
};
export type Actions = { [K in keyof typeof commands]: z.input<(typeof commands)[K]> };
export type ResponseBody<T> = { data: T } | { error: { code: string; message: string } };
export type CaseView = ReturnType<typeof import('./server.ts').snapshot>;
