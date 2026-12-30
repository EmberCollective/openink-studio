import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-window-controls-checks.tsx', import.meta.url));
