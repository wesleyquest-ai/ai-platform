import { EmptyState } from "@/components/layout/empty-state";
import { SectionHeading } from "@/components/layout/section-heading";

export default function DatasetsPage() {
  return <div className="space-y-6"><SectionHeading eyebrow="Data" title="Datasets" description="데이터셋과 수집 이력을 관리합니다." /><EmptyState title="등록된 데이터셋이 없습니다" description="Dataset API 연동 후 데이터셋 목록이 표시됩니다." /></div>;
}

