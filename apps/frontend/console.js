const $ = (q) => document.querySelector(q);
let touring = false;
let token = '',
  id = '',
  tab = 'Conversation',
  view,
  user,
  serial = 0;
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const pretty = (s) => s.replaceAll('_', ' ');
const out = $('#content');
function fail(e) {
  const target = $('#modal').open ? $('#modal p') : $('#error');
  target.textContent = e.message;
  target.hidden = false;
  if (target.id === 'error') setTimeout(() => (target.hidden = true), 6500);
}
const go = async (fn) => {
  try {
    $('#error').hidden = true;
    await fn();
  } catch (e) {
    fail(e);
  }
};
function button(text, fn, cls) {
  const b = el('button', text, cls);
  b.type = 'button';
  b.onclick = () =>
    go(async () => {
      b.disabled = true;
      try {
        await fn();
      } finally {
        b.disabled = false;
      }
    });
  return b;
}
async function api(route, payload) {
  const r = await fetch('/api/' + (touring ? 'tour/' : '') + route, {
    method: payload ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const reply = await r.json();
  if (!r.ok && r.status === 401 && touring) {
    setTimeout(() => location.reload(), 1800);
    throw Error('Tour session expired. Returning to the start page.');
  }
  if (!r.ok) throw Error(reply.error.code + ' - ' + reply.error.message);
  return reply.data;
}
function detail(title, value, open = false) {
  const d = el('details');
  d.open = open;
  d.append(el('summary', title), el('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));
  out.append(d);
}
function section(title, text, cls) {
  const s = el('section', null, cls);
  s.append(el('small', title));
  if (text) s.append(el('p', text));
  out.append(s);
  return s;
}
function heading(text, meta = '') {
  $('#crumb').textContent = 'Workspace   /   ' + active;
  $('#title').replaceChildren(el('small', meta), el('h1', text));
  $('nav').replaceChildren();
  out.classList.remove('paired');
  out.replaceChildren();
}
async function queue() {
  const data = await api('workspace');
  work = data.cases;
  policies = data.policies;
  $('#health').textContent = data.integrity.ok ? 'Audit intact' : 'Audit alert';
  $('#health').className = data.integrity.ok ? 'intact' : 'broken';
  return work;
}
async function select(key, area = 'Conversation') {
  id = key;
  tab = area;
  view = null;
  serial++;
  active = 'Cases';
  highlight();
  window.scrollTo(0, 0);
  await refresh();
}
async function refresh() {
  const n = ++serial;
  const next = await api('cases/' + id);
  if (n !== serial) return;
  if (!view || view.audit.length !== next.audit.length || view.workflow.status !== next.workflow.status) {
    view = next;
    draw();
    await queue();
  }
}
async function act(op, data = {}) {
  const current = id;
  const next = await api('cases/' + current + '/' + op, data);
  if (id === current) {
    view = next;
    draw();
    await queue();
  }
}
function form(label, op, fields, values = {}) {
  const f = el('form');
  f.append(el('h3', label));
  for (const [name, hint] of Object.entries(fields)) {
    const wrap = el('label', name.replace(/([A-Z])/g, ' $1').toLowerCase());
    const i = el(
      Array.isArray(hint)
        ? 'select'
        : ['text', 'statement', 'reason', 'description', 'problem', 'acceptance', 'metrics'].includes(name)
          ? 'textarea'
          : 'input',
    );
    if (Array.isArray(hint)) hint.forEach((x) => i.append(el('option', x)));
    else i.placeholder = hint;
    if (name === 'dueAt') i.type = 'datetime-local';
    i.name = name;
    i.required = !['blockedBy', 'alternatives', 'note', 'dueAt'].includes(name);
    wrap.append(i);
    f.append(wrap);
  }
  const b = el('button', label);
  f.append(b);
  f.onsubmit = (e) => {
    e.preventDefault();
    go(async () => {
      b.disabled = true;
      const data = { ...values };
      for (const [k, v] of new FormData(f))
        if (['acceptance', 'metrics', 'alternatives', 'blockedBy'].includes(k))
          data[k] = v
            .split(';')
            .map((x) => x.trim())
            .filter(Boolean);
        else if (v.trim()) data[k] = k === 'dueAt' ? new Date(v).toISOString() : v.trim();
      try {
        await act(op, data);
      } finally {
        b.disabled = false;
      }
    });
  };
  out.append(f);
}
function draw() {
  const v = view,
    w = v.workflow;
  heading(w.problem, w.id + '   /   ' + w.requestedBy + '   /   STEP ' + w.step);
  $('#title').append(badge(w.status), document.createTextNode('   ' + (w.classificationLabel || (touring?'Scripted scenario':'Unclassified'))));
  for (const t of ['Conversation', 'Investigation', 'Review', 'Product', 'Delivery', 'Audit'])
    $('nav').append(
      button(
        t,
        () => {
          tab = t;
          draw();
        },
        tab === t ? 'selected' : '',
      ),
    );
  if (touring && tab === 'Delivery') {
    for (const t of v.tickets) section(t.id + ' / ' + pretty(t.status), t.title + ' / ' + t.owner);
    for (const f of v.followups) section(f.id + ' / ' + f.status, f.text);
    if (v.resolution) detail('Resolution', v.resolution, true);
    if (!out.children.length) section('DELIVERY', 'No delivery activity yet.');
    return;
  }
  if (tab === 'Conversation') {
    for (const m of v.messages)
      if (m.role !== 'tool')
        section(m.role.toUpperCase() + '   ' + new Date(m.createdAt).toLocaleTimeString(), m.content, m.role);
    if (!touring && w.status === 'awaiting_user') form('Send answer', 'answer', { text: 'Answer the open questions' });
    if (w.status === 'running' && w.inFlight) section('INVESTIGATING', 'Processing step ' + w.step + '...');
    if (!touring && w.status === 'running' && !w.inFlight) out.append(button('Continue case', () => act('run')));
    if (w.status === 'awaiting_approval')
      out.append(
        button('Review proposal', () => {
          tab = 'Review';
          draw();
        }),
      );
    if (w.escalationReason) {
      section('HUMAN HANDOFF', w.escalationReason);
      if (!touring && /LLM call failed/.test(w.escalationReason))
        section(
          'NEXT STEP',
          'After correcting the provider settings, reopen this case from Delivery and resume the investigation.',
        );
    }
    form('Post requester update', 'update', { text: 'Progress or next steps' });
    pairEvidence(v);
  }
  if (tab === 'Investigation') {
    out.append(el('h3', 'Classification history'));
    for (const c of v.classifications)
      section(c.label + '  /  ' + Math.round(c.confidence * 100) + '%', c.rationale + ' ' + c.evidenceIds.join(', '));
    for (const k of ['facts', 'hypotheses', 'missing', 'questions']) detail(k + ' (' + v[k].length + ')', v[k]);
    out.append(el('h3', 'Evidence and tools'));
    for (const e of v.evidence)
      detail(e.id + '   ' + e.tool + '  /  ' + e.summary, JSON.stringify(e.input) + '\n\n' + e.content);
    detail('Decision attempts', v.decisions);
    for (const e of v.audit.filter((e) => e.type.startsWith('decision.') || e.type === 'step.failed'))
      detail('Step ' + e.payload.step + '   ' + e.type, e.payload);
  }
  if (tab === 'Review') {
    if (!v.patches.length) section('NO PATCHES', 'Validated proposals and regression results will appear here.');
    for (const p of [...v.patches].reverse()) {
      const check = p.validation?.shadow ?? p.validation;
      section(p.id + '   /   ' + p.targetFile + '   /   ' + pretty(p.status), p.summary);
      if (check?.passed != null) section('REGRESSION SUITE', check.passed + ' passed / ' + check.failed + ' failed');
      if (check?.error) section('VALIDATION FAILED', check.error);
      if (check?.review) detail('Local Git review  /  ' + check.review.commit.slice(0, 10), check.review.diff, true);
      else detail('Proposed edits', p.edits);
      detail('Regression results and hashes', p);
      const approval = v.approvals.find((x) => x.patchId === p.id);
      if (approval) {
        const row = section(approval.status + '   /   ' + approval.requiredRole, approval.note);
        const pr = v.audit.find((e) => e.type === 'github.review' && e.payload.approvalId === approval.id);
        if (pr && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(pr.payload.url)) {
          const link = el('a', 'GitHub review #' + pr.payload.number);
          link.href = pr.payload.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          row.append(link);
        }
        if (approval.status === 'pending' && approval.requiredRole === user.role && w.requestedBy !== user.id) {
          row.append(
            ...(v.githubEnabled && !pr && p.targetFile === 'src/aggregate.ts'
              ? [button('Open draft PR', () => act('pullrequest', { approvalId: approval.id }))]
              : []),
            button('Approve and verify', () => act('approve', { approvalId: approval.id })),
            button('Reject', () => act('reject', { approvalId: approval.id }), 'warning'),
          );
        }
      }
    }
  }
  if (tab === 'Product') {
    if (v.review) {
      const r = v.review;
      const card = section(
        'PRD v' + r.version,
        r.approvedBy
          ? 'Approved by ' + r.approvedBy
          : r.changed
            ? 'Inputs changed. Generate a new draft.'
            : r.open
              ? 'Resolve stakeholder conflicts before review.'
              : !r.intact
                ? 'Document integrity check failed.'
                : 'Awaiting independent product review.',
      );
      if (
        !r.approvedBy &&
        !r.open &&
        !r.changed &&
        r.intact &&
        ['product_manager', 'administrator'].includes(user.role) &&
        r.author !== user.id &&
        w.requestedBy !== user.id
      )
        card.append(
          button('Approve PRD v' + r.version, () => act('reviewprd', { version: r.version, sha256: r.sha256 })),
        );
    }
    for (const c of v.conflicts) {
      section(c.id + '   /   ' + c.status, c.description);
      if (c.status === 'open')
        form('Record decision', 'settle', { text: 'Explain how to resolve the conflict' }, { conflictId: c.id });
    }
    for (const r of v.requirements) {
      detail(r.key + ' v' + r.version + ' / ' + r.status, r, true);
      if (r.status === 'approved' && (!v.review || v.review.approvedBy))
        out.append(
          button('Prepare engineering ticket', () => {
            tab = 'Delivery';
            draw();
            const field = $('input[name=title]');
            field.value = r.key + ' v' + r.version + ' - ' + r.statement + ' / Acceptance: ' + r.acceptance.join('; ');
            field.focus();
          }),
        );
      if (
        r.status === 'draft' &&
        ['administrator', 'compliance', 'product_manager', 'finance_ops'].includes(user.role) &&
        user.id !== w.requestedBy
      )
        out.append(
          button('Approve ' + r.key + ' v' + r.version, () => act('sign', { key: r.key, version: r.version })),
        );
    }
    out.append(button('Generate PRD', () => act('prd')));
    for (const r of [...v.prds].reverse())
      detail(
        'PRD v' + r.version + ' / ' + (r.intact ? 'hash verified' : 'check failed'),
        r.markdown,
        r.version === v.review?.version,
      );
    if (
      v.draft &&
      v.review?.intact &&
      !v.review.changed &&
      (user.id === w.requestedBy || ['administrator', 'product_manager'].includes(user.role))
    ) {
      const editor = el('details');
      editor.append(el('summary', 'Revise the current document'));
      form(
        'Save new PRD version',
        'reviseprd',
        { problem: 'Problem and scope', metrics: 'Separate with ;', acceptance: 'Separate with ;' },
        { version: v.review.version, sha256: v.review.sha256 },
      );
      const fields = out.lastElementChild;
      fields.elements.namedItem('problem').value = v.draft.problem;
      fields.elements.namedItem('metrics').value = v.draft.metrics.join('; ');
      fields.elements.namedItem('acceptance').value = v.draft.acceptanceCriteria.join('; ');
      editor.append(fields);
      out.append(editor);
    }
    if (!touring && v.draft && v.review?.approvedBy) {
      const card = section('ASSIGN FROM APPROVED PRD', 'Select a requirement to prepare an engineering ticket.');
      for (const req of v.draft.requirements)
        card.append(
          button(
            req.id + ' / ' + req.statement,
            () => {
              tab = 'Delivery';
              draw();
              const field = $('input[name=title]');
              field.value =
                'PRD v' +
                v.review.version +
                ' ' +
                req.id +
                ' / ' +
                req.statement +
                ' / Acceptance: ' +
                v.draft.acceptanceCriteria.join('; ');
              field.focus();
            },
            'plain',
          ),
        );
    }
    form('Add requirement version', 'requirement', {
      key: 'Stable requirement key',
      statement: 'What must change?',
      acceptance: 'Separate criteria with ;',
      metrics: 'Measurable outcomes',
      alternatives: 'Other approaches',
    });
    form('Flag conflict', 'conflict', { keyA: 'First key', keyB: 'Second key', description: 'Competing expectations' });
  }
  if (tab === 'Delivery') {
    if (v.review?.staleTickets.length) {
      const r = v.review;
      const card = section(
        'REVIEW REQUIRED',
        'Check scope against PRD v' + r.version + ' for ' + r.staleTickets.join(', '),
      );
      if (r.approvedBy && ['product_manager', 'administrator'].includes(user.role))
        for (const ticketId of r.staleTickets)
          card.append(
            button('Confirm alignment of ' + ticketId, () =>
              act('reviewprd', { version: r.version, sha256: r.sha256, ticketId }),
            ),
          );
    }
    for (const t of v.tickets)
      form(
        t.id + ' ' + t.title + ' / ' + t.owner + ' / ' + t.status + ' / blockers ' + (t.blockedBy.join(', ') || 'none'),
        'status',
        { status: ['open', 'in_progress', 'blocked', 'done', 'reopened'] },
        { ticketId: t.id },
      );
    if (v.review && !v.review.approvedBy)
      section('TICKET CREATION LOCKED', 'Approve the current PRD in Product before assigning work.');
    else
      form('Create ticket', 'ticket', {
        title: 'Work to deliver',
        owner: ['engineer', 'finance-ops', 'compliance', 'product-manager', 'requester', 'administrator'],
        blockedBy: 'Ticket IDs separated with ;',
      });
    for (const f of v.followups) {
      const row = section(f.id + ' / ' + f.status, f.text);
      if (f.status === 'pending') row.append(button('Complete', () => act('done', { followupId: f.id })));
    }
    form('Add follow-up', 'followup', { text: 'Who needs to do what?', dueAt: 'Optional date and time' });
    if (v.resolution) detail('Resolution / ' + v.resolution.status, v.resolution, true);
    if (v.patches.length) out.append(button('Validate delivery', () => act('resolve')));
    else
      form('Validate delivery', 'resolve', {
        observation: 'Describe the measured outcome against acceptance criteria',
      });
    if (v.resolution?.status === 'validated') out.append(button('Confirm outcome', () => act('confirm')));
    if (['completed', 'escalated'].includes(w.status)) form('Reopen', 'reopen', { reason: 'What is still wrong?' });
  }
  if (tab === 'Audit') {
    section('GLOBAL CHAIN', v.integrity.ok ? 'Integrity verified' : 'Broken at ' + v.integrity.brokenAtSeq);
    for (const e of [...v.audit].reverse()) detail('#' + e.seq + '   ' + e.type, e);
  }
}
