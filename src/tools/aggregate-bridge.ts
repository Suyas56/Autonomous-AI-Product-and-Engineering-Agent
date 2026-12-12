// No host functions are exported to the guest.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';

const engine = await getQuickJS();
const source = stripTypeScriptTypes(readFileSync('guest.txt', 'utf8')).replace(
  /\bexport\s+function\s+summarizeCollections\b/,
  'function summarizeCollections',
);

export function summarizeCollections(rows: unknown[]) {
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(16 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    vm.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 800));
    const result = vm.evalCode(
      source + '\n;JSON.stringify(summarizeCollections(' + JSON.stringify(rows) + '))',
      'aggregate.js',
      { type: 'global' },
    );
    if (result.error) {
      result.error.dispose();
      throw new Error('Isolated aggregation failed or exceeded its execution budget');
    }
    try {
      if (vm.typeof(result.value) !== 'string') throw new Error('Expected a JSON result');
      return JSON.parse(vm.getString(result.value));
    } finally {
      result.value.dispose();
    }
  } finally {
    vm.dispose();
  }
}
