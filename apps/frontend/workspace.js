let active = 'Overview',
  work = [],
  policies = [];
const glyphs = {
  Overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  Cases: 'M3 5h6l2 3h10v12H3z M3 11h18',
  Approvals: 'M20 11v9H4V4h11 M8 11l4 4L22 4',
  Tickets: 'M3 4h18v6a2 2 0 0 0 0 4v6H3v-6a2 2 0 0 0 0-4z M15 5v2m0 4v2m0 4v2',
  'Follow-ups': 'M4 17V10a8 8 0 1 1 16 0v7l2 1H2z M10 21h4',
  Knowledge: 'M12 6Q7 2 2 5v15q5-3 10 0q5-3 10 0V5q-5-3-10 1v14',
  Collections: 'M4 20V9m6 11V4m6 16v-7m5 7H2',
  Evaluations: 'M3 19l6-8 4 4 8-11 M16 4h5v5',
  Audit: 'M12 2l8 3v7q0 6-8 10Q4 18 4 12V5z M8 12l3 3 5-6',
  search: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  add: 'M4 12h16M12 4v16',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  path.setAttribute('d', glyphs[name]);
  svg.append(path);
  return svg;
}
function badge(status) {
  return el('span', pretty(status), 'badge ' + status);
}
function date(iso) {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function panel(title, target) {
  const wrap = el('div', null, 'panel'),
    bar = el('div', null, 'bar');
  bar.append(el('h3', title));
  if (target) bar.append(button('View all', () => navigate(target), 'plain'));
  wrap.append(bar);
  return wrap;
}
function stats(items) {
  const grid = el('div', null, 'stats');
  for (const [label, value, glyph, link] of items) {
    const card = link ? button('', () => navigate(link), 'metric') : el('div', null, 'metric');
    const box = el('span', null, 'box');
    box.append(icon(glyph));
    card.append(box, el('span', label), el('strong', value));
    grid.append(card);
  }
  out.append(grid);
}
function attention() {
  const list = [];
  for (const w of work) {
    const add = (title, area, note, kind = 'task') => list.push({ w, title, area, note, kind });
    if (w.approval)
      add('Patch ' + w.approval.patchId + ' pending', 'Review', pretty(w.approval.requiredRole), 'approval');
    if (w.review && !w.review.approvedBy)
      add(
        'PRD v' + w.review.version + (w.review.changed ? ' needs revision' : ' pending'),
        'Product',
        'product manager',
        'approval',
      );
    for (const r of w.requirements) add('Review ' + r.key + ' v' + r.version, 'Product', 'stakeholder', 'approval');
    for (const c of w.conflicts) add('Resolve ' + c.factKey, 'Product', c.description);
    for (const q of w.questions) add('Clarification requested', 'Conversation', q.text);
    for (const t of w.tickets)
      if (t.status === 'blocked' || w.review?.staleTickets.includes(t.id))
        add(t.title, 'Delivery', t.status === 'blocked' ? 'Blocked by ' + t.blockedBy.join(', ') : 'Check new PRD');
    for (const f of w.followups)
      add(
        f.text,
        'Delivery',
        f.dueAt ? (Date.parse(f.dueAt) < Date.now() ? 'Overdue / ' : 'Due / ') + date(f.dueAt) : 'Open follow-up',
      );
    if (w.status === 'escalated') add('Human review needed', 'Conversation', w.escalationReason);
    if (w.resolution === 'validated') add('Confirm outcome', 'Delivery', w.requestedBy, 'approval');
  }
  return list;
}
function workItem(w, area, title, note, kind = 'Cases') {
  const item = button('', () => select(w.id, area), 'workitem');
  const text = el('div');
  text.append(el('b', title), el('span', note));
  item.append(icon(kind), text, icon('arrow'));
  return item;
}
function empty(node, label) {
  node.append(el('p', label, 'empty'));
}
function caseList(rows, overview = false) {
  const wrap = panel(overview ? 'Recent cases' : 'All cases', overview ? 'Cases' : null);
  if (!rows.length) empty(wrap, 'No matching cases. Start a new investigation or change your filters.');
  for (const w of rows) {
    const item = button('', () => select(w.id), 'case-row');
    const info = el('div');
    info.append(
      el('small', w.id + '   /   ' + date(w.updatedAt)),
      el('b', w.problem),
      el('span', w.classificationLabel || (w.scenario >= 0 ? demoScenarios[w.scenario][1] : 'Awaiting classification')),
    );
    item.append(info, badge(w.status), icon('arrow'));
    wrap.append(item);
  }
  return wrap;
}
function overview() {
  heading('Operations overview', 'WORKSPACE');
  if (user.role === 'administrator' && !user.rehearsal) {
    const invite = button(
      'Invite requester',
      async () => {
        const result = await api('invite', {});
        const card = section('SINGLE USE / 24 HOURS', 'Pass this invitation privately to the new requester.');
        const code = el('input');
        code.readOnly = true;
        code.type = 'password';
        code.value = result.invitation;
        card.append(
          code,
          button('Copy invitation', async () => {
            await navigator.clipboard.writeText(code.value);
            card.remove();
          }),
        );
        out.prepend(card);
      },
      'plain',
    );
    $('#title').append(invite);
  }
  const items = attention();
  const tickets = work.flatMap((w) => w.tickets);
  stats([
    ['Total cases', work.length, 'Cases', 'Cases'],
    ['Awaiting review', items.filter((i) => i.kind === 'approval').length, 'Approvals', 'Approvals'],
    ['Open tickets', tickets.filter((t) => t.status !== 'done').length, 'Tickets', 'Tickets'],
    ['Completed cases', work.filter((w) => w.status === 'completed').length, 'check', 'Cases'],
  ]);
  scenarioCards();
  const grid = el('div', null, 'split');
  const focus = panel('Needs attention', 'Follow-ups');
  for (const i of items.slice(0, 5)) focus.append(workItem(i.w, i.area, i.title, i.note, 'clock'));
  if (!items.length) empty(focus, 'All caught up. New questions and reviews will appear here.');
  grid.append(caseList(work.slice(0, 5), true), focus);
  out.append(grid);
  const events = panel('Recent activity', 'Audit');
  const recent = work
    .flatMap((w) => w.events.map((e) => ({ ...e, w })))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 5);
  for (const e of recent)
    events.append(
      workItem(
        e.w,
        'Audit',
        pretty(e.type.replace('.', ' ')).replace(/^prd /, 'PRD '),
        date(e.createdAt) + '  /  ' + e.w.problem,
        'Audit',
      ),
    );
  if (!recent.length) empty(events, 'No activity yet.');
  out.append(events);
}
function issues() {
  heading('Cases', 'INVESTIGATIONS');
  const filters = el('div', null, 'tools'),
    input = el('input'),
    status = el('select'),
    list = el('div');
  input.placeholder = 'Search by problem, case ID or classification';
  input.type = 'search';
  status.setAttribute('aria-label', 'Filter status');
  for (const key of ['All statuses', ...new Set(work.map((w) => w.status))])
    status.append(new Option(pretty(key), key));
  const filter = () =>
    list.replaceChildren(
      caseList(
        work.filter(
          (w) =>
            (status.selectedIndex === 0 || w.status === status.value) &&
            [w.id, w.problem, w.classificationLabel].join(' ').toLowerCase().includes(input.value.toLowerCase()),
        ),
      ),
    );
  input.oninput = status.onchange = filter;
  filters.append(input, status);
  out.append(filters, list);
  filter();
}
function board() {
  heading(active, 'WORKSPACE');
  if (active === 'Tickets') {
    const columns = el('div', null, 'columns');
    for (const [name, status] of [
      ['To do', ['open', 'reopened']],
      ['In progress', ['in_progress']],
      ['Blocked', ['blocked']],
      ['Done', ['done']],
    ]) {
      const col = panel(name);
      for (const w of work)
        for (const t of w.tickets.filter((t) => status.includes(t.status))) {
          col.append(
            workItem(
              w,
              'Delivery',
              t.title,
              t.id +
                ' / ' +
                t.owner +
                ' / ' +
                w.id +
                (t.blockedBy.length ? ' / Depends on ' + t.blockedBy.join(', ') : ''),
              'Tickets',
            ),
          );
        }
      if (col.children.length === 1) empty(col, 'No tickets');
      columns.append(col);
    }
    out.append(columns);
    const list = panel('Assign work from a case');
    for (const w of work) list.append(workItem(w, 'Delivery', w.problem, w.id, 'Cases'));
    if (!work.length) empty(list, 'Start a case to assign work.');
    out.append(list);
    return;
  }
  const pending = attention().filter((i) => active === 'Follow-ups' || i.kind === 'approval');
  const list = panel(pending.length + ' open items');
  for (const i of pending) {
    const row = workItem(
      i.w,
      i.area,
      i.title,
      i.note + ' / ' + i.w.problem,
      i.kind === 'approval' ? 'Approvals' : 'clock',
    );
    if (i.note?.startsWith('Overdue')) row.classList.add('overdue');
    list.append(row);
  }
  if (!pending.length) empty(list, 'Nothing pending.');
  out.append(list);
}
function knowledge() {
  heading('Knowledge library', 'ORGANIZATION');
  const box = el('input'),
    items = el('div');
  box.type = 'search';
  box.placeholder = 'Search policies, approved documents and confirmed cases';
  out.append(box, items);
  const render = () => {
    items.replaceChildren();
    const match = (text) => text.toLowerCase().includes(box.value.trim().toLowerCase());
    for (const p of policies)
      if (match(p.title + p.body)) {
        const d = el('details');
        d.append(el('summary', p.title), el('small', 'POLICY / ' + p.id), el('p', p.body));
        items.append(d);
      }
    for (const w of work)
      if (match(w.problem) && (w.resolution === 'confirmed' || w.review?.approvedBy))
        items.append(
          workItem(
            w,
            w.review?.approvedBy ? 'Product' : 'Delivery',
            w.problem,
            w.review?.approvedBy ? 'Approved PRD v' + w.review.version : 'Confirmed outcome',
            'Knowledge',
          ),
        );
    if (!items.children.length) empty(items, 'No matching documents.');
  };
  box.oninput = render;
  render();
}
function highlight() {
  $('#desk').classList.remove('show-menu');
  for (const b of document.querySelectorAll('#links button')) b.classList.toggle('current', b.dataset.view === active);
}
async function navigate(name) {
  active = name;
  id = '';
  view = null;
  highlight();
  window.scrollTo(0, 0);
  const request = ++serial;
  heading(name, 'WORKSPACE');
  const spinner = el('p', 'Loading workspace...', 'empty');
  out.append(spinner);
  await queue();
  if (serial !== request) return;
  spinner.remove();
  if (name === 'Overview') overview();
  else if (name === 'Cases') issues();
  else if (name === 'Knowledge') knowledge();
  else if (name === 'Collections') await collections(request);
  else if (name === 'Evaluations') await evaluations(request);
  else if (name === 'Audit') {
    const r = await api('audit');
    if (serial !== request) return;
    section('GLOBAL CHAIN', r.integrity.ok ? 'Integrity verified' : 'Broken at event ' + r.integrity.brokenAtSeq);
    for (const w of work) out.append(workItem(w, 'Audit', w.problem, w.id + ' / ' + w.step + ' steps', 'Audit'));
    if (r.events) detail('Global events', r.events);
  } else board();
}
