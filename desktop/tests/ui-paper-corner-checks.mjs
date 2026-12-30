import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-paper-corner-checks.tsx', import.meta.url), 'paperCornerChecks');
