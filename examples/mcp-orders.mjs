// Fictional, local-only read-only MCP fixture. Never attach production data here.
import http from 'node:http';
const port = Number(process.env.MCP_DEMO_PORT || 4323),
  key = process.env.MCP_DEMO_KEY;
if (!key || key.length < 16) throw Error('设置至少16字符的 MCP_DEMO_KEY 环境变量后启动');
const tool = {
  name: 'get_order',
  description: '仅查询虚构订单 DEMO-001 或 DEMO-002',
  annotations: { readOnlyHint: true, destructiveHint: false },
  inputSchema: {
    type: 'object',
    properties: { orderId: { type: 'string', enum: ['DEMO-001', 'DEMO-002'] } },
    required: ['orderId'],
    additionalProperties: false,
  },
};
http
  .createServer(async (req, res) => {
    if (
      req.headers.host !== `127.0.0.1:${port}` ||
      req.headers.origin ||
      req.headers.authorization !== 'Bearer ' + key
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.method !== 'POST' || req.url !== '/mcp') {
      res.writeHead(405);
      res.end();
      return;
    }
    try {
      let raw = '';
      for await (const c of req) {
        raw += c;
        if (raw.length > 16000) throw Error('large');
      }
      const b = JSON.parse(raw);
      if (b.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      let result, error;
      if (b.method === 'initialize')
        result = {
          protocolVersion: '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'fictional-orders', version: '1' },
        };
      else if (b.method === 'tools/list') result = { tools: [tool] };
      else if (b.method === 'tools/call' && b.params?.name === 'get_order') {
        const args = b.params.arguments;
        if (
          !args ||
          Object.keys(args).length !== 1 ||
          !tool.inputSchema.properties.orderId.enum.includes(args.orderId)
        )
          error = { code: -32602, message: 'Invalid arguments' };
        else
          result = {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  fictional: true,
                  orderId: args.orderId,
                  status: args.orderId === 'DEMO-001' ? '已发货／発送済み' : '处理中／処理中',
                }),
              },
            ],
          };
      } else error = { code: -32601, message: 'Method not found' };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: b.id, ...(error ? { error } : { result }) }));
    } catch {
      res.writeHead(400);
      res.end();
    }
  })
  .listen(port, '127.0.0.1', () => console.log(`虚构只读订单 MCP：http://127.0.0.1:${port}/mcp`));
