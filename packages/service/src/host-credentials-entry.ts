/**
 * Thin Node entry for MCP/CLI endpoint resolution and wire error helpers (#1015).
 * Do not import service-host, sharp, or other native host modules here.
 */

export {
  TEST_AGENT_IPC_PATH_ENV,
  resolveAgentIpcPath,
} from "./host/wire/agent-ipc-path.js";

export {
  HostWireError,
  getCollectorApiError,
  isHostWireError,
  hostWireError,
} from "./host/wire/errors.js";
