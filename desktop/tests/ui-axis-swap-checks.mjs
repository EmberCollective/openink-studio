import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-axis-swap-checks.tsx', import.meta.url));
