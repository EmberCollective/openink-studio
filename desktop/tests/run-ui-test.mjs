// Offline only. Setup: npm --prefix .cache/ui-editor-tests install --package-lock=false jsdom@26
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { installPaperImageMock } from './paper-image-mock.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const uiRequire = createRequire(path.join(root, 'desktop/ui/package.json'));
const testRequire = createRequire(path.join(root, '.cache/ui-editor-tests/package.json'));
const { JSDOM } = testRequire('jsdom');
const { build, stop } = uiRequire('esbuild');

export async function runUiTest(entry, suite = 'run', paperImages = true) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const { window } = dom;
  if (paperImages) installPaperImageMock(window);
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'HTMLInputElement', 'SVGElement', 'SVGSVGElement', 'Event', 'MouseEvent', 'KeyboardEvent']) {
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = callback => setTimeout(() => callback(Date.now()), 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  window.__TAURI_INTERNALS__ = {};
  Object.defineProperty(window.SVGSVGElement.prototype, 'viewBox', {
    get() {
      const [x, y, width, height] = (this.getAttribute('viewBox') || '0 0 160 240').split(/\s+/).map(Number);
      return { baseVal: { x, y, width, height } };
    },
  });
  Object.assign(window.SVGElement.prototype, {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 2400, right: 1600, bottom: 2400 }),
    setPointerCapture() {}, hasPointerCapture: () => false, releasePointerCapture() {},
  });
  const source = fileURLToPath(entry);
  const out = path.join(root, '.cache/ui-editor-tests', path.basename(source, '.tsx') + '.cjs');
  try {
    await build({
      entryPoints: [source], bundle: true, platform: 'node', format: 'cjs', outfile: out,
      jsx: 'automatic', nodePaths: [path.join(root, 'desktop/ui/node_modules')],
      plugins: [{
        name: 'offline-ipc',
        setup(builder) {
          builder.onResolve({ filter: /^@tauri-apps\// }, () => ({
            path: fileURLToPath(new URL('./tauri-mock.mjs', import.meta.url)),
          }));
        },
      }],
    });
    await testRequire(out)[suite]();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    window.close();
    stop();
  }
  // React's scheduler retains a MessageChannel after the root unmounts.
  process.exit(process.exitCode || 0);
}
