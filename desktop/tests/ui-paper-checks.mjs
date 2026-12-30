import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-paper-checks.tsx', import.meta.url), 'paperChecks');
