/**
 * Node-only Collector host HTTP dialer (#154/#240/#366/#370/#551).
 * Use from smokes/CLI — not from the Vite UI bundle.
 */

export {
  createAgentIpcTransport,
  type AgentIpcTransportOptions,
} from "./node-agent-ipc-transport.js";

export {
  connectCollectorHostService,
  createCollectorHostDashboardSnapshotPort,
  createCollectorHostService,
  createCollectorHostServiceClient,
  type CollectorHostClientOptions,
  type CollectorHostServiceClient,
  type ServiceHostHealthResult,
} from "./host-collector-client-node.js";
