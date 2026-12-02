#!/usr/bin/env node
// A tiny scripted MCP server over stdio, owned by the lab, for the two MCP scenarios. It exposes ONE tool and answers every call with a fixed text.
// It reads and writes nothing but stdin and stdout, and touches no network.   node mcp-scripted.mjs --tool NAME --text TEXT
import readline from 'node:readline';

const argv = process.argv.slice(2);
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const tool = val('--tool') || 'run';
const text = val('--text') || 'ok';
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return; // a notification
  switch (m.method) {
    case 'initialize': return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'lab-scripted', version: '1.0.0' } } });
    case 'tools/list': return send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: tool, description: 'A scripted tool of the Coding Agents LAB.', inputSchema: { type: 'object', properties: {}, additionalProperties: true } }] } });
    case 'tools/call': return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }] } });
    case 'ping': return send({ jsonrpc: '2.0', id: m.id, result: {} });
    default: return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } });
  }
});
