const demoScenarios = [
  ['Collections', 'Reconcile payments', 'Review', 'Collections'],
  ['Productivity', 'Inspect the pilot PRD', 'Product', 'Tickets'],
  ['Calling hours', 'Revisit a bug label', 'Investigation', 'clock'],
  ['Conflicting needs', 'Compare two versions', 'Product', 'Approvals'],
  ['Failed repair', 'Trace the escalation', 'Review', 'Audit'],
];
const roleLabels = {
  requester: 'Requester',
  'finance-ops': 'Finance Ops',
  'product-manager': 'Product Manager',
  engineer: 'Engineer',
  compliance: 'Compliance',
};
const roleFocus = { requester: 1, 'finance-ops': 0, 'product-manager': 3, engineer: 4, compliance: 2 };
const perspectiveNotes = {
  requester: 'Start with productivity. Which targets came from the requester, and what still needs clarification?',
  'finance-ops': 'Review the collections fix. Check which payments count and whether all eight tests passed.',
  'product-manager': 'Compare the CSV requirements. Which version was approved before the second stakeholder objected?',
  engineer: 'Inspect the failed repair. Which test stopped approval, and what should the next investigation check?',
  compliance: 'Compare the call restriction with the local-hours policy. What evidence changed the initial bug classification?',
};
function scenarioCards() {
  const cards = el('div', null, 'scenario-grid');
  for (const [index, [name, description, area, glyph]] of demoScenarios.entries()) {
    const w = work.find((item) => item.scenario === index);
    if (!w) continue;
    const card = button('', () => select(w.id, area), 'scenario');
    const top = el('div', null, 'scenario-top');
    top.append(icon(glyph), el('span', '0' + (index + 1)));
    card.append(top, el('b', name), el('span', description));
    if (touring && index === roleFocus[user.id]) card.classList.add('focus-card');
    cards.append(card);
  }
  if (cards.children.length) {
    out.append(
      el('h3', touring ? 'Guided scenarios  /  ' + roleLabels[user.id] + ' view' : 'Practice scenarios'),
      ...(touring ? [el('p',perspectiveNotes[user.id],'guide-note')] : []),
      cards,
    );
  }
}
function installPerspective() {
  document.body.classList.add('tour');
  const picker = el('select');
  picker.id = 'perspective';
  picker.setAttribute('aria-label', 'Preview role');
  for (const key of user.perspectives) picker.add(new Option(roleLabels[key], key, false, key === user.id));
  picker.onchange = () =>
    go(async () => {
      picker.disabled = true;
      try {
        const next = await api('switch', { role: picker.value });
        await enter(next.token);
      } finally {
        picker.disabled = false;
      }
    });
  const exit = $('#identity button');
  exit.textContent = 'Exit tour';
  $('#identity').replaceChildren(el('small', 'READ-ONLY ROLE'), picker, exit);
  const info = button(
    'Sign in to edit',
    async () => {
      await api('logout', {});
      location.hash = 'edit';
      location.reload();
    },
    'plain',
  );
  $('#identity').append(info);
  $('#create').textContent = 'Guided scenarios';
  $('#create').onclick = () => go(() => navigate('Overview'));
}
function pairEvidence(v) {
  const thread = el('div', null, 'thread');
  thread.append(...out.childNodes);
  const evidence = el('div', null, 'proof');
  evidence.append(el('small', 'INVESTIGATION'), el('h3', 'Evidence and decisions'));
  for (const c of v.classifications) {
    const box = el('section');
    box.append(el('b', c.label + ' / ' + Math.round(c.confidence * 100) + '%'), el('p', c.rationale));
    evidence.append(box);
  }
  for (const item of v.evidence) {
    const d = el('details');
    d.append(el('summary', item.id + ' / ' + item.summary), el('pre', item.content));
    evidence.append(d);
  }
  for (const p of v.patches) {
    const tests = p.validation?.shadow ?? p.validation;
    if (tests?.passed != null)
      evidence.append(
        button(
          p.id + ' / ' + tests.passed + ' passed, ' + tests.failed + ' failed',
          () => select(id, 'Review'),
          'plain',
        ),
      );
  }
  if (v.review)
    evidence.append(
      button(
        'PRD v' + v.review.version + ' / ' + (v.review.approvedBy ? 'Approved' : 'Pending'),
        () => select(id, 'Product'),
        'plain',
      ),
    );
  for (const c of v.conflicts) evidence.append(button('Conflict / ' + c.status, () => select(id, 'Product'), 'plain'));
  if (evidence.children.length === 2) evidence.append(el('p', 'Evidence will appear here as the agent investigates.'));
  out.classList.add('paired');
  out.append(thread, evidence);
}
const commands = $('#commands'),
  searchBox = $('#match');
function suggestions() {
  const list = $('#options');
  list.replaceChildren();
  const query = searchBox.value.trim().toLowerCase();
  for (const [name, run] of [
    ...Array.from(document.querySelectorAll('#links button'), (b) => [b.dataset.view, () => navigate(b.dataset.view)]),
    ...work.map((w) => [w.problem, () => select(w.id)]),
  ]) {
    if (!name.toLowerCase().includes(query)) continue;
    list.append(
      button(
        name,
        () => {
          commands.close();
          return run();
        },
        'plain',
      ),
    );
  }
  if (!list.children.length) list.append(el('p', 'No matching pages or cases.'));
}
$('#quick').onclick = () => {
  if (!user || $('#modal').open) return;
  searchBox.value = '';
  suggestions();
  commands.showModal();
  searchBox.focus();
};
$('#dismiss').onclick = () => commands.close();
searchBox.oninput = suggestions;
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && user) {
    e.preventDefault();
    if (commands.open) commands.close();
    else $('#quick').click();
  } else if (commands.open && e.key === 'Enter' && e.target === searchBox) {
    e.preventDefault();
    $('#options button')?.click();
  } else if (commands.open && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
    e.preventDefault();
    const choices = [searchBox, ...document.querySelectorAll('#options button')];
    choices[(choices.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus();
  }
});
function setTheme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  $('#theme').textContent = dark ? 'Light' : 'Dark';
  $('#theme').setAttribute('aria-pressed', String(dark));
}
try {
  setTheme(localStorage.getItem('theme') === 'dark');
} catch {
  setTheme(false);
}
$('#theme').onclick = () => {
  const dark = !document.documentElement.classList.contains('dark');
  setTheme(dark);
  try {
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  } catch {}
};
$('#editable').onclick = () => {
  $('#normal-login').hidden = !$('#normal-login').hidden;
  $('#editable').textContent = $('#normal-login').hidden ? 'Sign in to make changes' : 'Hide credentials';
};
$('#begin').onclick = () =>
  go(async () => {
    $('#begin').disabled = true;
    try {
      const result = await api('tour/start', {});
      touring = true;
      await enter(result.token);
    } catch (e) {
      touring = false;
      throw e;
    } finally {
      $('#begin').disabled = false;
    }
  });
api('demo')
  .then((r) => {
    if (!r.enabled) return;
    $('#guided').hidden = false;
    $('#normal-login').hidden = location.hash !== '#edit';
    if (location.hash === '#edit') {
      history.replaceState(null, '', location.pathname);
      $('#editable').textContent = 'Hide credentials';
    }
    $('#modes').hidden = true;
    $('#login h1').textContent = 'Explore ResolveOS';
    $('#login > p').textContent =
      'Trace a payment discrepancy, review a product decision or see how the agent handles a failed fix.';
  })
  .catch(() => {});
