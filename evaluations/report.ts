import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
const files = readdirSync('tests')
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => 'tests/' + f);
const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], {
  encoding: 'utf8',
  windowsHide: true,
  timeout: 300000,
});
if (run.error) throw run.error;
const rows = [...run.stdout.matchAll(/^(not ok|ok) \d+ - (.+)\r?\n  ---\r?\n  duration_ms: ([\d.]+)/gm)].map((m) => ({
  name: m[2]!,
  ok: m[1] === 'ok',
  ms: Number(m[3]),
}));
const passed = rows.filter((r) => r.ok).length,
  failed = rows.length - passed;
if (!rows.length || !run.stdout.includes('# tests ' + rows.length + '\n')) throw new Error('Incomplete test report');
const report = { recordedAt: new Date().toISOString(), node: process.version, passed, failed, rows };
writeFileSync('evaluations/engine.json', JSON.stringify(report, null, 2) + '\n');
writeFileSync(
  'evaluations/ENGINE.md',
  '# Deterministic engine checks\n\nNode ' +
    report.node +
    ' on ' +
    report.recordedAt +
    '. ' +
    passed +
    ' passed and ' +
    failed +
    ' failed. Uses scripted decisions and provider stubs. No live intelligence is measured.\n\nResult | ms | Test\n---|---|---\n' +
    rows.map((r) => (r.ok ? 'PASS' : 'FAIL') + ' | ' + r.ms + ' | ' + r.name.replaceAll('|', '/')).join('\n') +
    '\n',
);
console.log(passed + ' passed, ' + failed + ' failed');
if (run.status !== 0) {
  console.error(run.stdout);
  process.exitCode = 1;
}
