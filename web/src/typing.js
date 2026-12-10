// Presentation-only pacing for a Mock answer. It never delays the request or changes its result;
// Real has no added wait, and unit tests exercise the completed answer without a 900 ms pause.
export const MOCK_THINK_MS = 900;
export function mockPause(mode, { signal, immediate = import.meta.env.MODE === "test" } = {}) {
  if (mode !== "mock" || immediate) return Promise.resolve();
  const milliseconds = MOCK_THINK_MS;
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); signal?.removeEventListener("abort", stop); reject(new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, milliseconds);
    signal?.addEventListener("abort", stop, { once: true });
  });
}
