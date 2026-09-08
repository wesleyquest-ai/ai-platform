import "server-only";

export function getServerApiBaseUrl() {
  return process.env.API_INTERNAL_URL ?? "http://api.ai-platform.svc.cluster.local:8080";
}

