import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-three-point-checks.tsx', import.meta.url), 'threePointChecks');
