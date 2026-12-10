// First: cut the run off from the owner's gateway settings and API key (the web tests start the lab's real server).
import "../../server/test/isolate.js";
import "@testing-library/jest-dom/vitest";

// React Flow measures the DOM; jsdom has no layout, so give it the few browser APIs it reads.
class RO { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = globalThis.ResizeObserver || RO;
globalThis.DOMMatrixReadOnly = globalThis.DOMMatrixReadOnly || class { constructor() { this.m22 = 1; } };
Object.defineProperties(HTMLElement.prototype, {
  offsetWidth: { configurable: true, get() { return 200; } },
  offsetHeight: { configurable: true, get() { return 80; } },
});

// Some Node versions expose a half-working global localStorage that shadows jsdom's; use a plain in-memory one.
if (typeof globalThis.localStorage?.clear !== "function") {
  const store = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() },
  });
}

// jsdom has no scrolling; the reel and the step scroll call these.
Element.prototype.scrollTo = Element.prototype.scrollTo || function scrollTo() {};
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function scrollIntoView() {};
window.scrollTo = () => {};
// The copied kit revokes a download's object URL after the anchor click; jsdom has neither URL method.
URL.createObjectURL = URL.createObjectURL || (() => "blob:test");
URL.revokeObjectURL = URL.revokeObjectURL || (() => {});

// xterm.js (the Real agent tab's terminal) paints colours through a 1x1 canvas; jsdom has no canvas, so give it a context that answers with one opaque pixel.
HTMLCanvasElement.prototype.getContext = function getContext() {
  return { fillStyle: "", fillRect() {}, clearRect() {}, getImageData: () => ({ data: [0, 0, 0, 255] }), measureText: () => ({ width: 8 }), canvas: this };
};
