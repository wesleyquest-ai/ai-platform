"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useHealthQuery } from "@/features/system/hooks/use-health-query";

export function PlatformHealthCard() {
  const health = useHealthQuery();

  if (health.isPending) {
    return <Card aria-busy="true"><CardHeader><CardTitle>API 상태</CardTitle><CardDescription>API 상태를 확인하고 있습니다.</CardDescription></CardHeader></Card>;
  }

  if (health.isError) {
    return <Card><CardHeader><CardTitle className="flex items-center gap-2">API 상태 <Badge variant="destructive">Error</Badge></CardTitle><CardDescription>{health.error.message}</CardDescription></CardHeader><CardContent><Button variant="outline" onClick={() => health.refetch()}>다시 확인</Button></CardContent></Card>;
  }

  return <Card><CardHeader><CardTitle className="flex items-center gap-2">API 상태 <Badge>Healthy</Badge></CardTitle><CardDescription>환경: {health.data.environment}</CardDescription></CardHeader></Card>;
}

