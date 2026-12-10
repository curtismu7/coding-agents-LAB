import { afterEach, describe, expect, it, vi } from "vitest";
import { mockPause, MOCK_THINK_MS } from "./typing";

// Production delay is tested explicitly (the default is zero only in unit tests).
describe("Mock's presentation pause", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("waits 900 ms for Mock and never delays a Real answer", async () => {
    expect(MOCK_THINK_MS).toBe(900);
    vi.useFakeTimers();
    let answered = false;
    const wait = mockPause("mock", { immediate: false }).then(() => { answered = true; });
    await vi.advanceTimersByTimeAsync(899);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(answered).toBe(true);
    await expect(mockPause("real", { immediate: false })).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts a pending answer so Reset or a newer run discards it", async () => {
    vi.useFakeTimers();
    const own = new AbortController();
    const waiting = mockPause("mock", { signal: own.signal, immediate: false });
    own.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });

  it("is zero in the unit-test environment by default", async () => {
    await expect(mockPause("mock")).resolves.toBeUndefined();
  });
});
