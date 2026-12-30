import { runUiTest } from './run-ui-test.mjs';

const suite = process.argv.includes('--registration') ? 'registrationChecks' : process.argv.includes('--canvas') ? 'appIntegration' : 'run';
await runUiTest(new URL('./ui-editor-smoke.tsx', import.meta.url), suite);
