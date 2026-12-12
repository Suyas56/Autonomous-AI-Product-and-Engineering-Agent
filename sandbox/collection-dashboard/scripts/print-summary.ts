import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDashboardSummary } from '../src/api.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const summary = getDashboardSummary(path.resolve(here, '..', 'data', 'collections.db'));
console.log(JSON.stringify(summary, null, 2));
