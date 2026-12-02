// Which key presses the terminal turns into a key name for the server. Ctrl+C copies a selection and sends nothing; the dialog keys and Ctrl-C (no selection) are sent; all else is dropped.
import { describe, expect, it } from "vitest";
import { copySelection, keyAction } from "./Terminal";

const key = (k, extra = {}) => ({ type: "keydown", key: k, ctrlKey: false, metaKey: false, altKey: false, ...extra });
describe("keyAction", () => {
  it("Ctrl+C with a selection copies and sends nothing; without a selection it sends the agent's Ctrl-C", () => {
    expect(keyAction(key("c", { ctrlKey: true }), true)).toEqual({ send: null, copy: true });
    expect(keyAction(key("C", { ctrlKey: true }), true)).toEqual({ send: null, copy: true });
    expect(keyAction(key("c", { ctrlKey: true }), false)).toEqual({ send: "ctrl-c" });
  });
  it("sends only the dialog keys, and nothing for typing, modified keys or key-up", () => {
    for (const [k, name] of [["1", "1"], ["2", "2"], ["3", "3"], ["Enter", "enter"], ["Escape", "esc"], ["ArrowUp", "up"], ["ArrowDown", "down"]]) expect(keyAction(key(k), false)).toEqual({ send: name });
    for (const k of ["a", "x", " ", "Backspace", "Tab", "4", "ArrowLeft"]) expect(keyAction(key(k), false).send).toBeNull();
    expect(keyAction(key("1", { ctrlKey: true }), false).send).toBeNull(); expect(keyAction(key("Escape", { altKey: true }), false).send).toBeNull();
    expect(keyAction({ ...key("1"), type: "keyup" }, false).send).toBeNull();
  });
});

describe("copySelection", () => {
  it("a clipboard that refuses (or does not exist) is never an unhandled rejection", async () => {
    const saved = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    try {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
      await expect(copySelection("selected text")).resolves.toBeUndefined();
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => { throw new Error("sync refusal"); } } });
      expect(() => copySelection("x")).not.toThrow();
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      expect(() => copySelection("x")).not.toThrow();
    } finally { if (saved) Object.defineProperty(navigator, "clipboard", saved); else delete navigator.clipboard; }
  });
});
