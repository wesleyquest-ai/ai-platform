import { z } from "zod";

export const workflowFilterSchema = z.object({
  query: z.string().trim().max(100, "검색어는 100자 이하여야 합니다."),
});

export type WorkflowFilter = z.infer<typeof workflowFilterSchema>;

