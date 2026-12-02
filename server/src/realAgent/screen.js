// A small virtual screen: enough of a VT100 to read the interactive agent's output as a person would see it, so the lab can tell when the input prompt is
// ready and when the agent's own permission dialog is showing. It also answers the terminal's own questions (cursor position, device attributes) so the
// agent does not wait for a terminal that is not asking anyone. Pure code: no I/O.
export class Screen {
  constructor(rows, cols) { this.rows = rows; this.cols = cols; this.grid = Array.from({ length: rows }, () => Array(cols).fill(' ')); this.r = 0; this.c = 0; this.history = []; this.buf = ''; this.replies = []; }
  scroll() { this.history.push(this.grid.shift().join('').trimEnd()); this.grid.push(Array(this.cols).fill(' ')); }
  lf() { if (this.r === this.rows - 1) this.scroll(); else this.r++; }
  put(ch) { if (this.c >= this.cols) { this.c = 0; this.lf(); } this.grid[this.r][this.c++] = ch; }
  eraseLine(m, from = this.c) { const g = this.grid[this.r]; if (m === 2) g.fill(' '); else if (m === 1) g.fill(' ', 0, Math.min(from + 1, this.cols)); else g.fill(' ', Math.min(from, this.cols)); }
  csi(p, f) {
    const priv = p.startsWith('?') || p.startsWith('>') || p.startsWith('<') || p.startsWith('=');
    const n = p.replace(/^[?<>=]/, '').split(';').map((x) => (x === '' ? NaN : Number(x)));
    const a = Number.isNaN(n[0]) ? 1 : n[0];
    const clampR = (v) => Math.max(0, Math.min(this.rows - 1, v)); const clampC = (v) => Math.max(0, Math.min(this.cols - 1, v));
    if (priv) { if (f === 'u' && p === '?') this.replies.push('\x1b[?0u'); return; }
    switch (f) {
      case 'A': this.r = clampR(this.r - a); break;
      case 'B': this.r = clampR(this.r + a); break;
      case 'C': this.c = clampC(this.c + a); break;
      case 'D': this.c = clampC(this.c - a); break;
      case 'E': this.r = clampR(this.r + a); this.c = 0; break;
      case 'F': this.r = clampR(this.r - a); this.c = 0; break;
      case 'G': this.c = clampC(a - 1); break;
      case 'd': this.r = clampR(a - 1); break;
      case 'H': case 'f': this.r = clampR((Number.isFinite(n[0]) ? n[0] : 1) - 1); this.c = clampC((Number.isFinite(n[1]) ? n[1] : 1) - 1); break; // a missing parameter (ESC [ H) means 1: n[1] is undefined, not NaN, there
      case 'J': { const m = Number.isNaN(n[0]) ? 0 : n[0]; if (m === 2 || m === 3) { for (const g of this.grid) g.fill(' '); } else if (m === 0) { this.eraseLine(0); for (let i = this.r + 1; i < this.rows; i++) this.grid[i].fill(' '); } else { this.eraseLine(1); for (let i = 0; i < this.r; i++) this.grid[i].fill(' '); } break; }
      case 'K': this.eraseLine(Number.isNaN(n[0]) ? 0 : n[0]); break;
      case 'X': this.grid[this.r].fill(' ', this.c, Math.min(this.c + a, this.cols)); break;
      case 'P': { const g = this.grid[this.r]; g.splice(this.c, a); while (g.length < this.cols) g.push(' '); break; }
      case 'L': for (let i = 0; i < a; i++) { this.grid.splice(this.r, 0, Array(this.cols).fill(' ')); this.grid.pop(); } break;
      case 'M': for (let i = 0; i < a; i++) { this.grid.splice(this.r, 1); this.grid.push(Array(this.cols).fill(' ')); } break;
      case 'S': for (let i = 0; i < a; i++) this.scroll(); break;
      case 'n': if (n[0] === 6) this.replies.push(`\x1b[${this.r + 1};${this.c + 1}R`); break;
      case 'c': this.replies.push('\x1b[?62;c'); break;
      default: break; // m (colour), h, l, s, u, t, q ... ignored
    }
  }
  feed(text) {
    const s = this.buf + text; this.buf = '';
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\x1b') {
        if (i + 1 >= s.length) { this.buf = s.slice(i); return; }
        const k = s[i + 1];
        if (k === '[') {
          let j = i + 2; while (j < s.length && !/[@-~]/.test(s[j])) j++;
          if (j >= s.length) { this.buf = s.slice(i); return; }
          this.csi(s.slice(i + 2, j), s[j]); i = j + 1; continue;
        }
        if (k === ']' || k === 'P' || k === '_' || k === '^') { // OSC / DCS / APC / PM: up to BEL or ST
          let j = i + 2; while (j < s.length && s[j] !== '\x07' && !(s[j] === '\x1b' && s[j + 1] === '\\')) j++;
          if (j >= s.length) { this.buf = s.slice(i); return; }
          i = s[j] === '\x07' ? j + 1 : j + 2; continue;
        }
        if ('()*+'.includes(k)) { i += 3; continue; }
        i += 2; continue; // ESC 7, 8, =, >, M ...
      }
      if (ch === '\n') { this.lf(); this.c = 0; } else if (ch === '\r') this.c = 0; else if (ch === '\b') this.c = Math.max(0, this.c - 1);
      else if (ch === '\t') this.c = Math.min(this.cols - 1, (this.c + 8) & ~7);
      else if (ch >= ' ' && ch !== '\x7f') this.put(ch);
      i++;
    }
  }
  text() { return this.grid.map((g) => g.join('').trimEnd()).join('\n').replace(/\n+$/, ''); }
  all() { return `${this.history.join('\n')}\n${this.text()}`; }
}
