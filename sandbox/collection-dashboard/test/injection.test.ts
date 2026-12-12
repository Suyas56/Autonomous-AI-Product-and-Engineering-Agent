import { test } from 'node:test';
import assert from 'node:assert/strict';

// Failure-injection hook. Set COLLECTION_INJECT_FAILURE=1 to make the regression suite fail on purpose.
// Used by the engine's failure-injection tests; never set in normal operation.
test('injection hook is off by default', () => {
  if (process.env.COLLECTION_INJECT_FAILURE === '1') {
    assert.fail('injected regression failure (COLLECTION_INJECT_FAILURE=1)');
  }
  assert.equal(process.env.COLLECTION_INJECT_FAILURE === '1', false);
});
