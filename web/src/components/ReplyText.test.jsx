import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ReplyText from "./ReplyText";

const view = (text) => render(<ReplyText text={text} />).container.firstChild;

describe("a model reply's Markdown is shown as formatting, never as markup", () => {
  it("bold, italic and inline code become elements and lose their markers", () => {
    const el = view("**What changed:** the call is *retried* once with `fn()`.");
    expect(el.querySelector("strong")).toHaveTextContent("What changed:");
    expect(el.querySelector("em")).toHaveTextContent("retried");
    expect(el.querySelector("code")).toHaveTextContent("fn()");
    expect(el.textContent).toBe("What changed: the call is retried once with fn().");
  });

  it("a fenced block keeps its lines and is not formatted inside", () => {
    const el = view("Here:\n\n```js\nconst a = **b**;\n  return a;\n```\nDone.");
    const pre = el.querySelector("pre");
    expect(pre.textContent).toBe("const a = **b**;\n  return a;");
    expect(pre.querySelector("strong")).toBeNull();
    expect(pre).toHaveAttribute("tabindex", "0");
    expect(el.textContent).toContain("Done.");
  });

  it("an unclosed fence runs to the end of the reply", () => {
    expect(view("```\nhalf a block").querySelector("pre").textContent).toBe("half a block");
  });

  it("bullet and numbered lists, and headings", () => {
    const el = view("## Steps\n\n- one\n- **two**\n\n1. first\n2. second");
    expect(el.querySelector("h4")).toHaveTextContent("Steps");
    expect([...el.querySelectorAll("ul > li")].map((li) => li.textContent)).toEqual(["one", "two"]);
    expect(el.querySelector("ul strong")).toHaveTextContent("two");
    expect([...el.querySelectorAll("ol > li")].map((li) => li.textContent)).toEqual(["first", "second"]);
  });

  it("HTML and links stay text: nothing a model writes becomes markup, a link or an image", () => {
    const el = view('<img src=x onerror="alert(1)"> [click](https://evil.example) ![i](https://evil.example/p.png) <b>b</b>');
    expect(el.querySelector("img, a, b, script")).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(el.textContent).toContain("[click](https://evil.example)");
  });

  it("unpaired markers and lone asterisks stay as they are", () => {
    const el = view("2 * 3 * 4 and a **dangling and a ` tick");
    expect(el.querySelector("strong, em, code")).toBeNull();
    expect(el.textContent).toBe("2 * 3 * 4 and a **dangling and a ` tick");
  });

  it("hidden and bidirectional characters stay visible escapes, inside formatting too", () => {
    const el = view("**a‮b** `c​d`");
    expect(el.textContent).toBe("a\\u202eb c\\u200bd");
  });
});
