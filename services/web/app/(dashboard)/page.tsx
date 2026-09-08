import { Activity, Boxes, Database, Workflow } from "lucide-react";

import { SectionHeading } from "@/components/layout/section-heading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PlatformHealthCard } from "@/features/system/components/platform-health-card";

const capabilities = [
  { title: "Workflows", description: "Prefect 작업과 배포 상태", icon: Workflow },
  { title: "Experiments", description: "MLflow 실험과 실행 이력", icon: Activity },
  { title: "Models", description: "모델 버전과 배포 수명주기", icon: Boxes },
  { title: "Datasets", description: "데이터셋과 MinIO 아티팩트", icon: Database },
] as const;

export default function DashboardPage() {
  return (
    <div className="space-y-8">
      <SectionHeading eyebrow="Overview" title="AI Platform" description="워크플로, 실험, 모델과 데이터를 한곳에서 운영합니다." />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {capabilities.map(({ title, description, icon: Icon }) => (
          <Card key={title}>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{title}</CardTitle>
              <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <CardDescription>{description}</CardDescription>
            </CardContent>
          </Card>
        ))}
      </div>
      <PlatformHealthCard />
    </div>
  );
}

