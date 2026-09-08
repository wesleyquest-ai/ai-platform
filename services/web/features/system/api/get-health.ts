import { apiClient } from "@/lib/api/client";

export async function getHealth() {
  const { data, error } = await apiClient.GET("/healthz");

  if (error || !data) {
    throw new Error("API health check failed");
  }

  return data;
}
