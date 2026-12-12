const $ = (q) => document.querySelector(q);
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
const fail = (e) => ($('#error').textContent = e.message);
const go = async (fn) => {
  try {
    $('#error').textContent = '';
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
  const r = await fetch('/api/' + route, {
    method: payload ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const reply = await r.json();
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
  $('#title').replaceChildren(el('small', meta), el('h1', text));
  $('nav').replaceChildren();
  out.replaceChildren();
}
async function queue() {
  const cases = await api('cases');
  $('#counts').textContent =
    cases.length +
    (cases.length === 1 ? ' CASE  /  ' : ' CASES  /  ') +
    cases.filter((w) => w.status.startsWith('awaiting')).length +
    ' WAITING';
  $('#cases').replaceChildren(
    ...cases.reverse().map((w) => {
      const b = button(w.problem.slice(0, 84), () => select(w.id), id === w.id ? 'selected' : '');
      b.prepend(el('small', pretty(w.status).toUpperCase()));
      return b;
    }),
  );
  return cases;
}
async function select(key) {
  id = key;
  tab = 'Conversation';
  view = null;
  serial++;
  await refresh();
  await queue();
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
        : ['text', 'statement', 'reason', 'description'].includes(name)
          ? 'textarea'
          : 'input',
    );
    if (Array.isArray(hint)) hint.forEach((x) => i.append(el('option', x)));
    else i.placeholder = hint;
    i.name = name;
    i.required = !['blockedBy', 'alternatives', 'note'].includes(name);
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
        else if (v.trim()) data[k] = v.trim();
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
  $('#title').append(
    el('span', pretty(w.status), 'badge'),
    document.createTextNode('   ' + (w.classificationLabel || 'Unclassified')),
  );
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
  if (tab === 'Conversation') {
    for (const m of v.messages)
      if (m.role !== 'tool')
        section(m.role.toUpperCase() + '   ' + new Date(m.createdAt).toLocaleTimeString(), m.content, m.role);
    if (w.status === 'awaiting_user') form('Send answer', 'answer', { text: 'Answer the open questions' });
    if (w.status === 'running') out.append(button('Continue case', () => act('run')));
    if (w.status === 'awaiting_approval')
      out.append(
        button('Review proposal', () => {
          tab = 'Review';
          draw();
        }),
      );
    if (w.escalationReason) section('HUMAN HANDOFF', w.escalationReason);
    form('Post requester update', 'update', { text: 'Progress or next steps' });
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
        if (approval.status === 'pending' && approval.requiredRole === user.role && w.requestedBy !== user.id) {
          row.append(
            button('Approve and verify', () => act('approve', { approvalId: approval.id })),
            button('Reject', () => act('reject', { approvalId: approval.id }), 'warning'),
          );
        }
      }
    }
  }
  if (tab === 'Product') {
    for (const c of v.conflicts) {
      section(c.id + '   /   ' + c.status, c.description);
      if (c.status === 'open')
        form('Record decision', 'settle', { text: 'Explain how to resolve the conflict' }, { conflictId: c.id });
    }
    for (const r of v.requirements) {
      detail(r.key + ' v' + r.version + ' / ' + r.status, r, true);
      if (r.status === 'approved')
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
      detail('PRD v' + r.version + ' / ' + (r.intact ? 'verified' : 'check failed'), r.markdown, true);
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
    for (const t of v.tickets)
      form(
        t.id + ' ' + t.title + ' / ' + t.owner + ' / ' + t.status + ' / blockers ' + (t.blockedBy.join(', ') || 'none'),
        'status',
        { status: ['open', 'in_progress', 'blocked', 'done', 'reopened'] },
        { ticketId: t.id },
      );
    form('Create ticket', 'ticket', {
      title: 'Work to deliver',
      owner: ['engineer', 'finance-ops', 'compliance', 'product-manager', 'requester', 'administrator'],
      blockedBy: 'Ticket IDs separated with ;',
    });
    for (const f of v.followups) {
      const row = section(f.id + ' / ' + f.status, f.text);
      if (f.status === 'pending') row.append(button('Complete', () => act('done', { followupId: f.id })));
    }
    form('Add follow-up', 'followup', { text: 'Who needs to do what?' });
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
$('#login').onsubmit = (e) => {
  e.preventDefault();
  go(async () => {
    token = $('#login input').value.trim();
    user = await api('me');
    $('#login').reset();
    $('#login').hidden = true;
    $('#desk').hidden = false;
    $('#identity').replaceChildren(
      el('span', user.displayName),
      button('Sign out', () => location.reload()),
    );
    const cases = await queue();
    if (cases.length) await select(cases[0].id);
    else heading('Start a case to investigate a problem', 'YOUR QUEUE IS EMPTY');
  });
};
$('#intake').onsubmit = (e) => {
  e.preventDefault();
  go(async () => {
    const r = await api('cases', { problem: $('#problem').value });
    $('#intake').reset();
    await select(r.workflow.id);
  });
};
function leave(title) {
  id = '';
  view = null;
  serial++;
  heading(title);
  go(queue);
}
$('#eval').onclick = () =>
  go(async () => {
    leave('Evaluation results');
    for (const { suite, results } of await api('evaluations')) {
      if (!results) {
        section(suite, 'No recorded runs');
        continue;
      }
      if (suite === 'engine') {
        detail('Deterministic engine / ' + results.passed + ' passed, ' + results.failed + ' failed', results);
        continue;
      }
      out.append(el('h3', 'Live model'));
      const status = await api('evaluations/status');
      if (status.running) section('RUNNING', status.running);
      if (user.role === 'administrator' && !status.running) {
        const names = (await api('contract')).evaluation.properties.name.enum;
        const select = el('select');
        names.forEach((n) => select.append(el('option', n)));
        out.append(
          select,
          button('Run live evaluation', async () => {
            await api('evaluations', { name: select.value });
            $('#eval').click();
          }),
        );
      }
      for (const r of Object.values(results))
        detail(
          r.name + ' / ' + r.status + ' / ' + (r.outcome ? 'check passed' : 'needs review') + ' / ' + r.ms + ' ms',
          r,
        );
    }
  });
$('#chain').onclick = () =>
  go(async () => {
    leave('Audit integrity');
    const r = await api('audit');
    detail('Chain verification', r.integrity, true);
    if (r.events) detail('Global events', r.events);
  });
$('#search').onsubmit = (e) => {
  e.preventDefault();
  go(async () => {
    leave('Policy search');
    for (const h of await api('knowledge?q=' + encodeURIComponent($('#search input').value)))
      section(h.title, h.excerpt);
    if (!out.children.length) section('NO MATCH', 'Try different policy terms.');
  });
};
setInterval(() => {
  if (id && view && !document.activeElement.closest('form')) refresh().catch(fail);
}, 2200);
