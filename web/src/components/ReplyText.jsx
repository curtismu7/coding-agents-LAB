import { visible } from "../safeText";

// A model reply's Markdown, shown as formatting the way a chat app does. A small subset on purpose: paragraphs, headings,
// bullet and numbered lists, fenced code, and inline bold, italic and code. Everything becomes React text, so HTML,
// links and images a model writes stay as plain text (nothing it writes becomes markup, a link or a request), and
// hidden and bidirectional characters are made visible first, as everywhere else on the page.
const FENCE = /^\s*```/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const INLINE = /`([^`\n]+)`|\*\*(?=\S)([^\n]*?\S)\*\*|\*(?=[^\s*])([^*\n]*?[^\s*])\*/;

function inline(text, key = "i") {
  const out = [];
  let rest = text;
  let n = 0;
  for (let m = INLINE.exec(rest); m; m = INLINE.exec(rest)) {
    if (m.index) out.push(rest.slice(0, m.index));
    const k = `${key}-${n += 1}`;
    if (m[1] !== undefined) out.push(<code key={k}>{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k}>{inline(m[2], k)}</strong>);
    else out.push(<em key={k}>{inline(m[3], k)}</em>);
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) out.push(rest);
  return out;
}

const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || NUMBERED.test(line);

export function blocks(text) {
  const lines = visible(text).split("\n");
  const out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    if (FENCE.test(line)) {
      const body = [];
      for (i += 1; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i += 1) body.push(lines[i]);
      i += 1;
      out.push({ type: "code", text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { out.push({ type: "heading", text: heading[1] }); i += 1; continue; }
    const listOf = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (listOf) {
      const items = [];
      for (; i < lines.length && listOf.test(lines[i]); i += 1) items.push(listOf.exec(lines[i])[1]);
      out.push({ type: listOf === BULLET ? "ul" : "ol", items });
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i += 1) para.push(lines[i]);
    out.push({ type: "p", text: para.join("\n") });
  }
  return out;
}

export default function ReplyText({ text }) {
  return <div className="cl-md">{blocks(text).map((b, i) => {
    const k = `b${i}`;
    // A wide code block scrolls inside its box, so it takes focus for keyboard scrolling.
    if (b.type === "code") return <pre key={k} tabIndex={0}><code>{b.text}</code></pre>;
    if (b.type === "heading") return <h4 key={k}>{inline(b.text, k)}</h4>;
    if (b.type === "ul" || b.type === "ol") {
      const List = b.type;
      return <List key={k}>{b.items.map((item, j) => <li key={`${k}-${j}`}>{inline(item, `${k}-${j}`)}</li>)}</List>;
    }
    return <p key={k}>{inline(b.text, k)}</p>;
  })}</div>;
}
