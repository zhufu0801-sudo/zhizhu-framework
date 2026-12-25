// Bundled plugin entry for the read-only MCP connector.
import { createMcp } from './service.mjs';

export function install(ctx) {
  const core = ctx.core,
    handle = createMcp(core);
  return {
    routes: { mcp: (request) => handle(request.raw) },
    // Maintenance staff may manage connections here; granting and calling tools stay with the company.
    operatorResources: ['mcp'],
    // Tools the company administrator granted on its connections, offered to the agent as <key>.<tool>.
    toolProvider: {
      list: ({ tenant, member }) => handle.tools(tenant, member.role),
      call: ({ tenant, user, name, arguments: args }) => handle.invoke(tenant, user.id, name, args),
    },
    traceMetadata: (tenant) => ({ mcpRevision: handle.revision(tenant) }),
    exportConfig: ({ tenant }) => handle.exportConfig(tenant),
    importConfig: ({ tenant, data, apply, userId }) => handle.importConfig(tenant, data, apply === true, userId),
  };
}
