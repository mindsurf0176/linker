import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerTeamTools } from "./team-mcp.js";
import { ProjectError } from "./team-ai.js";
import { translateServerMessage } from "./i18n.js";

export async function handleTeamMcpHttp(req, res, body, { store, id, bearer, lang = "ko" }) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = registerTeamTools(({ name }, args) => {
    try {
      const result = store.projectRequest({ bearer }, id, name, args);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      const message = error instanceof ProjectError ? error.message : "팀 요청에 실패했습니다.";
      return { isError: true, content: [{ type: "text", text: JSON.stringify({
        error: translateServerMessage(message, lang), ...(error instanceof ProjectError && error.conflict)
      }) }] };
    }
  }, { lang });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } finally { await server.close(); }
}
