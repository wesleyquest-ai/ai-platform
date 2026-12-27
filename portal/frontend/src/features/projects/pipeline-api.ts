import { apiQuery } from "@/lib/api"
export type PipelineItem = { project: string; dag: string }
export const pipelineDirectory = apiQuery<{ items: PipelineItem[]; unavailable: string[] }>("/pipelines")
export function pipelineLink({ project, dag }: PipelineItem) {
  return "/projects/" + encodeURIComponent(project) + "/pipelines?" + new URLSearchParams({ dag })
}
