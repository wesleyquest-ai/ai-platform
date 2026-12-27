import { ViewTabs } from "@/components/common/view-tabs"
import { Cpu, Layers3 } from "lucide-react"
import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"

export function ProjectSections({ resources, workloads, workloadLabel, count }: {
  resources: ReactNode
  workloads: ReactNode
  workloadLabel: "Pods" | "Workloads"
  count: number
}) {
  return (
    <Tabs defaultValue="resources" className="min-w-0 gap-5">
      <ViewTabs label="Project details">
        <TabsTrigger value="resources"><Cpu aria-hidden="true" />Resources</TabsTrigger>
        <TabsTrigger value="workloads">
          <Layers3 aria-hidden="true" />{workloadLabel}<Badge variant="secondary" className="ml-1">{count}</Badge>
        </TabsTrigger>
      </ViewTabs>
      <TabsContent value="resources">{resources}</TabsContent>
      <TabsContent value="workloads">{workloads}</TabsContent>
    </Tabs>
  )
}
