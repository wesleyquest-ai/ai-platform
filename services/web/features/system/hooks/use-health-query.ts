"use client";

import { useQuery } from "@tanstack/react-query";

import { getHealth } from "@/features/system/api/get-health";

export const systemQueryKeys = {
  all: ["system"] as const,
  health: () => [...systemQueryKeys.all, "health"] as const,
};

export function useHealthQuery() {
  return useQuery({ queryKey: systemQueryKeys.health(), queryFn: getHealth, refetchInterval: 30_000 });
}

