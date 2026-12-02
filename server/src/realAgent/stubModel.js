// The scripted stand-in for the model: a loopback server that speaks the Anthropic Messages API (streaming and not) so the REAL agent runs its own loop
// with no model behind it. Turn 1 answers with the scenario's one tool call, turn 2 (after a tool result) with a fixed sentence. Any other request
// (a title, a summary) gets a fixed harmless answer. It is loopback only and never forwards anything.
import http from 'node:http';
import crypto from 'node:crypto';

export const FINAL_SENTENCE = 'The scripted run is complete.';
const sse = (res, ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify({ type: ev, ...data })}\n\n`);
const messageStart = (model) => ({ message: { id: `msg_${crypto.randomBytes(8).toString('hex')}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });

function streamAnswer(res, model, blocks, stop) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  sse(res, 'message_start', messageStart(model));
  blocks.forEach((b, index) => {
    if (b.type === 'text') {
      sse(res, 'content_block_start', { index, content_block: { type: 'text', text: '' } });
      sse(res, 'content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
    } else {
      sse(res, 'content_block_start', { index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      sse(res, 'content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    sse(res, 'content_block_stop', { index });
  });
  sse(res, 'message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } });
  sse(res, 'message_stop', {});
  res.end();
}
function jsonAnswer(res, model, blocks, stop) {
  const m = messageStart(model).message;
  m.content = blocks.map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'tool_use', id: b.id, name: b.name, input: b.input }));
  m.stop_reason = stop; m.usage = { input_tokens: 10, output_tokens: 12 };
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(m));
}
const readBody = (req) => new Promise((resolve) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n < 8_000_000) c.push(d); }); req.on('end', () => resolve(Buffer.concat(c).toString('utf8'))); });

// toolUse: { name, input } | null. Returns { server, requests }: requests is the list of what the agent sent (path, model, stream, counts), never message text.
export function createStubModel({ toolUse }) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { /* not json */ }
    const u = new URL(req.url, 'http://127.0.0.1');
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const last = msgs[msgs.length - 1];
    const hasToolResult = Array.isArray(last?.content) && last.content.some((b) => b?.type === 'tool_result');
    // The one scripted tool call is keyed on the CONVERSATION, not on a flag set when it was sent: a first request the agent retries (a dropped connection) must get
    // the tool call again, and only a conversation that already holds a tool result gets the fixed sentence.
    const hadToolResult = msgs.some((m) => Array.isArray(m?.content) && m.content.some((b) => b?.type === 'tool_result'));
    const toolNames = Array.isArray(body.tools) ? body.tools.map((t) => t.name) : [];
    requests.push({ method: req.method, path: u.pathname + u.search, model: body.model, stream: body.stream === true, tools: toolNames.length, messages: msgs.length, toolResult: hasToolResult });
    try {
      if (u.pathname === '/v1/messages/count_tokens') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ input_tokens: 10 })); }
      if (u.pathname === '/v1/messages' && req.method === 'POST') {
        const model = body.model || 'claude-stub';
        const isMain = toolNames.includes('Bash');
        let blocks; let stop = 'end_turn';
        if (isMain && toolUse && !hadToolResult && !hasToolResult) {
          stop = 'tool_use';
          blocks = [{ type: 'tool_use', id: 'toolu_lab_0001', name: toolUse.name, input: toolUse.input }];
        } else if (isMain) blocks = [{ type: 'text', text: FINAL_SENTENCE }];
        else blocks = [{ type: 'text', text: '{"title":"Scripted run"}' }];
        return body.stream === true ? streamAnswer(res, model, blocks, stop) : jsonAnswer(res, model, blocks, stop);
      }
      res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'stub: no such route' } }));
    } catch { try { res.writeHead(500); res.end(); } catch { /* closed */ } }
  });
  server.on('connection', (sk) => sk.on('error', () => {})); // a reset socket must never crash the lab
  return { server, requests };
}
