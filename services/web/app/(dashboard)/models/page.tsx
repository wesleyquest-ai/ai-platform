import { EmptyState } from "@/components/layout/empty-state";
import { SectionHeading } from "@/components/layout/section-heading";

export default function ModelsPage() {
  return <div className="space-y-6"><SectionHeading eyebrow="Registry" title="Models" description="모델 버전과 stage를 관리합니다." /><EmptyState title="등록된 모델이 없습니다" description="Model Registry API 연동 후 모델 목록이 표시됩니다." /></div>;
}

