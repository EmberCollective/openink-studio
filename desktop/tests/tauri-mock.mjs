const count = key => { globalThis[key] = (globalThis[key] || 0) + 1; };

export const getCurrentWindow = () => globalThis.__testNativeWindow || {
  destroy: async () => count('__windowCloseCount'),
  close: async () => count('__windowCloseCount'),
  setTitle: async title => { globalThis.__windowTitle = title; },
  minimize: async () => count('__windowMinimizeCount'),
  toggleMaximize: async () => count('__windowMaximizeCount'),
  isMaximized: async () => false,
  onResized: async () => () => {},
  startDragging: async () => count('__windowDragCount'),
  onCloseRequested: async handler => {
    globalThis.__windowCloseRequest = handler;
    return () => {
      if (globalThis.__windowCloseRequest === handler) delete globalThis.__windowCloseRequest;
    };
  },
};

export class Channel {
  constructor(onmessage = () => {}) { this.onmessage = onmessage; }
}
export const invoke = (...args) => globalThis.__invokeMock(...args);
export const open = (...args) => globalThis.__openMock(...args);
export const save = (...args) => globalThis.__saveMock ? globalThis.__saveMock(...args) : Promise.resolve('offline.svg');
export const ask = (...args) => globalThis.__askMock ? globalThis.__askMock(...args) : Promise.resolve(true);
