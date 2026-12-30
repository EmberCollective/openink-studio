import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-page-additions-checks.tsx', import.meta.url), 'run', false);
