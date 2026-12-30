import { runUiTest } from './run-ui-test.mjs';

await runUiTest(new URL('./ui-native-close-checks.tsx', import.meta.url));
