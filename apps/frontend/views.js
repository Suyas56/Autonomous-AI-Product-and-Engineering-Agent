async function collections(request) {
  heading('Collections', 'SYNTHETIC SANDBOX');
  const wait = el('p', 'Running the dashboard against seeded records in isolation...', 'empty');
  out.append(wait);
  let data;
  try {
    data = await api('collections');
  } finally {
    wait.remove();
  }
  if (request !== serial) return;
  const money = (c) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const gap = data.reported - data.ledger;
  stats([
    ['Transactions', data.rows.length, 'Cases'],
    ['Dashboard', money(data.reported), 'Collections'],
    ['Policy ledger', money(data.ledger), 'check'],
    ['Difference', money(gap), 'Evaluations'],
  ]);
  const info = section(
    'RECONCILIATION',
    gap === 0
      ? 'Dashboard and ledger agree.'
      : 'The dashboard is ' +
          money(Math.abs(gap)) +
          (gap < 0 ? ' below' : ' above') +
          ' the non-reversed payment total. Values are in currency units.',
  );
  info.append(
    touring
      ? button('View investigation', () => select(work.find((w) => w.scenario === 0).id, 'Investigation'))
      : button('Investigate discrepancy', () =>
          intake(
            'The collection dashboard reports ' +
              data.reported +
              ' cents and the policy ledger reports ' +
              data.ledger +
              ' cents across ' +
              data.rows.length +
              ' transactions. Please investigate this discrepancy.',
          ),
        ),
  );
  const chart = panel('Regional comparison');
  const max = Math.max(...data.regions.flatMap((r) => [r.ledger, r.reported]), 1);
  for (const r of data.regions) {
    const row = el('div', null, 'chart');
    row.append(el('b', r.region), el('span', r.count + ' records'));
    for (const field of ['reported', 'ledger']) {
      const bar = el('progress', null, field);
      bar.max = max;
      bar.value = r[field];
      row.append(el('span', field), bar, el('b', money(r[field])));
    }
    chart.append(row);
  }
  out.append(chart);
  const table = panel('Transaction explorer'),
    filters = el('div', null, 'tools'),
    region = el('select'),
    status = el('select'),
    search = el('input');
  search.placeholder = 'Transaction ID';
  search.type = 'search';
  for (const r of ['All regions', ...data.regions.map((r) => r.region)]) region.append(new Option(r, r));
  for (const s of ['All statuses', ...new Set(data.rows.map((r) => r.status)), 'reversed'])
    status.append(new Option(s, s));
  const rows = el('div', null, 'ledger');
  function render() {
    const filtered = data.rows.filter(
      (r) =>
        (!region.selectedIndex || region.value === r.region) &&
        (!status.selectedIndex || (status.value === 'reversed' ? r.reversed : r.status === status.value)) &&
        r.id.includes(search.value.trim().toLowerCase()),
    );
    rows.replaceChildren();
    const list = el('table'),
      head = el('tr');
    for (const s of ['ID', 'Date', 'Region', 'Status', 'Due', 'Paid', 'Ledger']) head.append(el('th', s));
    list.append(head);
    for (const r of filtered) {
      const tr = el('tr');
      for (const v of [
        r.id,
        r.created_at.slice(0, 10),
        r.region,
        r.status + (r.reversed ? ' / reversed' : ''),
        money(r.amount_due_cents),
        money(r.amount_paid_cents),
        money(r.reversed ? 0 : r.amount_paid_cents),
      ])
        tr.append(el('td', v));
      list.append(tr);
    }
    rows.append(el('small', filtered.length + ' MATCHES'), list);
  }
  filters.append(search, region, status);
  table.append(filters, rows);
  out.append(table);
  search.oninput = status.onchange = region.onchange = render;
  render();
}
async function evaluations(n) {
  const suites = await api('evaluations'),
    status = await api('evaluations/status');
  if (n !== serial) return;
  const engine = suites.find((s) => s.suite === 'engine')?.results;
  const live = Object.values(suites.find((s) => s.suite === 'live')?.results ?? {});
  const score = (key) => (live.length ? live.filter((r) => r[key]).length + ' / ' + live.length : 'No runs');
  stats([
    ['Engine passed', engine ? engine.passed + ' / ' + (engine.passed + engine.failed) : 'No runs', 'check'],
    ['Live outcomes', score('outcome'), 'Evaluations'],
    ['Label matches', score('classificationMatch'), 'Cases'],
    ['Cited evidence', score('cited'), 'Knowledge'],
  ]);
  if (status.running) section('RUNNING', status.running);
  if (user.role === 'administrator' && !user.rehearsal && !status.running) {
    const names = (await api('contract')).evaluation.properties.name.enum;
    if (n !== serial) return;
    const selector = el('select');
    names.forEach((x) => selector.append(new Option(x, x)));
    const controls = section('LIVE EVALUATION', 'Uses the configured provider and consumes quota.');
    controls.append(
      selector,
      button('Run evaluation', async () => {
        await api('evaluations', { name: selector.value });
        await navigate('Evaluations');
      }),
    );
  }
  const estimate = live.filter((r) => r.model === 'gemini-3.1-flash-lite').flatMap((r) => r.calls ?? []);
  const measured = estimate.filter((c) => Number.isFinite(c.prompt) && Number.isFinite(c.completion));
  if (measured.length) {
    const cost = measured.reduce((sum, c) => sum + (c.prompt * 0.25 + c.completion * 1.5) / 1000000, 0);
    section(
      'ESTIMATED TEXT COST  /  GEMINI 3.1 FLASH-LITE',
      '$' +
        cost.toFixed(4) +
        ' at standard paid rates for ' +
        measured.length +
        ' of ' +
        estimate.length +
        ' recorded calls. Excludes missing usage, discounts and free tier. Actual charges may differ.',
    );
  }
  const count = live.filter((r) => r.tokens != null);
  if (live.length)
    section(
      'LATEST LIVE OBSERVATIONS',
      count.reduce((sum, r) => sum + r.tokens, 0).toLocaleString() +
        ' reported tokens across ' +
        count.length +
        ' cases. Outcome and exact class are separate checks. A citation alone does not prove relevance.',
    );
  for (const r of live) {
    detail(
      r.name +
        ' / ' +
        pretty(r.status) +
        ' / ' +
        (r.outcome ? 'check passed' : 'needs review') +
        ' / ' +
        (r.ms / 1000).toFixed(1) +
        ' s',
      r,
    );
  }
  if (engine) detail('Deterministic engine checks', engine);
}
function intake(text = '') {
  $('#problem').value = text;
  $('#modal p').textContent =
    'Use synthetic data only. Your configured model will receive this case and relevant evidence.';
  $('#modal').showModal();
  $('#problem').focus();
}
$('#create').prepend(icon('add'));
$('#create').onclick = () => intake();
$('#close').onclick = () => $('#modal').close();
$('#find').prepend(icon('search'));
$('#find').onclick = () =>
  go(async () => {
    await navigate('Cases');
    $('.tools input')?.focus();
  });
$('#menu').onclick = () => $('#desk').classList.toggle('show-menu');
$('#intake').onsubmit = (e) => {
  e.preventDefault();
  go(async () => {
    const submit = $('#intake button:last-child');
    submit.disabled = true;
    try {
      const r = await api('cases', { problem: $('#problem').value });
      $('#modal').close();
      await select(r.workflow.id);
    } finally {
      submit.disabled = false;
    }
  });
};
for (const name of [
  'Overview',
  'Cases',
  'Approvals',
  'Tickets',
  'Follow-ups',
  'Knowledge',
  'Collections',
  'Evaluations',
  'Audit',
]) {
  const link = button(name, () => navigate(name));
  link.dataset.view = name;
  link.prepend(icon(name));
  if (name === 'Overview' || name === 'Knowledge')
    $('#links').append(el('small', name === 'Overview' ? 'WORKSPACE' : 'RESOURCES'));
  $('#links').append(link);
}
async function enter(value) {
  token = value.trim();
  user = await api('me');
  $('#login').reset();
  $('#roles').replaceChildren();
  $('#access').hidden = true;
  $('#desk').hidden = false;
  $('#identity').replaceChildren(
    el('small', 'SIGNED IN AS'),
    el('b', user.displayName),
    button(
      'Sign out',
      async () => {
        try {
          await api('logout', {});
        } finally {
          location.reload();
        }
      },
      'plain',
    ),
  );
  if (touring) installPerspective();
  await navigate('Overview');
}
let mode = 0;
document.querySelectorAll('.mode').forEach(
  (b, i) =>
    (b.onclick = () => {
      mode = i;
      document.querySelectorAll('.mode').forEach((x, j) => x.classList.toggle('on', i === j));
      $('#token-field').hidden = $('#demo-options').hidden = $('#secret').disabled = i !== 0;
      $('#member').hidden = $('#email').disabled = $('#password').disabled = i === 0;
      $('#invite-field').hidden = $('#invitation').disabled = i !== 2;
      $('#password').autocomplete = i === 2 ? 'new-password' : 'current-password';
      $('#submit-login').textContent = i === 2 ? 'Create requester account' : 'Sign in';
    }),
);
$('#login').onsubmit = (e) => {
  e.preventDefault();
  go(async () => {
    const btn = $('#submit-login');
    btn.disabled = true;
    try {
      if (!mode) return await enter($('#secret').value);
      const creds = { email: $('#email').value, password: $('#password').value };
      if (mode === 2) creds.invitation = $('#invitation').value;
      const r = await api(mode === 2 ? 'register' : 'login', creds);
      await enter(r.token);
    } finally {
      btn.disabled = false;
    }
  });
};
$('#credentials').onchange = (e) =>
  go(async () => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 8192) throw Error('Select a local demo token file.');
    const roles = JSON.parse(await file.text());
    $('#roles').replaceChildren();
    for (const [key, value] of Object.entries(roles)) {
      if (typeof value === 'string' && /^[a-f0-9]{48,64}$/.test(value))
        $('#roles').append(button(key, () => enter(value), 'plain'));
    }
    if (!$('#roles').children.length) throw Error('No demo tokens found.');
  });
setInterval(() => {
  if (touring || document.hidden || $('#modal').open || document.activeElement.closest('form')) return;
  if (id && view) refresh().catch(fail);
}, 2500);
setInterval(() => {
  if (
    !document.hidden &&
    !touring &&
    user &&
    !id &&
    !$('#modal').open &&
    ['Overview', 'Follow-ups', 'Approvals', 'Tickets'].includes(active)
  )
    navigate(active).catch(fail);
}, 30000);
