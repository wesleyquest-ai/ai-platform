import { EmptyState } from "@/components/layout/empty-state";
import { SectionHeading } from "@/components/layout/section-heading";

export default function ExperimentsPage() {
  return <div className="space-y-6"><SectionHeading eyebrow="Tracking" title="Experiments" description="MLflow 실험과 run을 비교합니다." /><EmptyState title="표시할 experiment가 없습니다" description="MLflow API 연동 후 실험 목록이 표시됩니다." /></div>;
}

