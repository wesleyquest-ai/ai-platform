import type { Metadata } from "next";

import { EmptyState } from "@/components/layout/empty-state";
import { SectionHeading } from "@/components/layout/section-heading";
import { WorkflowFilterForm } from "@/features/workflows/components/workflow-filter-form";

export const metadata: Metadata = { title: "Workflows" };

export default async function WorkflowsPage({ searchParams }: { searchParams: Promise<{ query?: string }> }) {
  const { query = "" } = await searchParams;

  return (
    <div className="space-y-6">
      <SectionHeading eyebrow="Orchestration" title="Workflows" description="Prefect workflow와 deployment를 조회하고 실행합니다." />
      <WorkflowFilterForm defaultQuery={query} />
      <EmptyState
        title={query ? `“${query}” 검색 결과가 없습니다` : "등록된 workflow가 없습니다"}
        description="Workflow API가 연결되면 이 영역에 loading, error, empty, success 상태로 목록이 표시됩니다."
      />
    </div>
  );
}

