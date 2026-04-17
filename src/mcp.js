import { createInterface } from 'node:readline';

const PROTOCOL_VERSION = '2024-11-05';

export class McpServer {
  constructor({ name, version, tools }) {
    this.name = name;
    this.version = version;
    this.tools = tools;
    this.initialized = false;
  }

  start() {
    const rl = createInterface({ input: process.stdin, terminal: false });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try { msg = JSON.parse(trimmed); } catch {
        this.send({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null });
        return;
      }
      this.handle(msg).catch((err) => {
        this.send({
          jsonrpc: '2.0',
          id: msg.id ?? null,
          error: { code: -32603, message: err.message || String(err) },
        });
      });
    });
    rl.on('close', () => process.exit(0));
  }

  send(msg) {
    process.stdout.write(JSON.stringify(msg) + '\n');
  }

  async handle(msg) {
    const { method, id, params } = msg;
    if (method === 'initialize') {
      this.initialized = true;
      this.send({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: this.name, version: this.version },
        },
      });
      return;
    }
    if (method === 'notifications/initialized' || method === 'initialized') return;
    if (method === 'tools/list') {
      this.send({
        jsonrpc: '2.0', id,
        result: {
          tools: this.tools.map((t) => ({
            name: t.name, description: t.description, inputSchema: t.inputSchema,
          })),
        },
      });
      return;
    }
    if (method === 'tools/call') {
      const tool = this.tools.find((t) => t.name === params?.name);
      if (!tool) {
        this.send({
          jsonrpc: '2.0', id,
          error: { code: -32602, message: `Unknown tool: ${params?.name}` },
        });
        return;
      }
      try {
        const result = await tool.handler(params.arguments || {});
        this.send({
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }],
          },
        });
      } catch (err) {
        this.send({
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text: `Error: ${err.message}` }],
            isError: true,
          },
        });
      }
      return;
    }
    if (method === 'ping') {
      this.send({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (id !== undefined) {
      this.send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  }
}
