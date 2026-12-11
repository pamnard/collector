/**
 * Thin Node entry for MCP/CLI credential resolution.
 * Do not import service-host, sharp, or other native host modules here.
 */

export {
  SERVICE_HOST_TOKEN_ENV,
  SERVICE_HOST_TOKEN_FILENAME,
  defaultServiceHostTokenPath,
  generateServiceHostToken,
  readServiceHostTokenFile,
  removeServiceHostTokenFile,
  resolveServiceHostToken,
  writeServiceHostTokenFile,
} from "./host/wire/auth.js";

export {
  SERVICE_HOST_BASE_URL_ENV,
  SERVICE_HOST_BASE_URL_FILENAME,
  defaultServiceHostBaseUrlPath,
  readServiceHostBaseUrlFile,
  removeServiceHostBaseUrlFile,
  resolveServiceHostBaseUrl,
  writeServiceHostBaseUrlFile,
  type ResolveServiceHostBaseUrlOptions,
} from "./host/wire/base-url.js";

export {
  HostWireError,
  formatHostConnectFailure,
  getCollectorApiError,
  isHostWireError,
  hostWireError,
} from "./host/wire/errors.js";
