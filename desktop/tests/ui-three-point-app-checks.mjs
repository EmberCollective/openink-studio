import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-three-point-app-checks.tsx', import.meta.url));
