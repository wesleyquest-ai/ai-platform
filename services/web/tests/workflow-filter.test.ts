import { describe, expect, it } from "vitest";

import { workflowFilterSchema } from "@/features/workflows/schemas/workflow-filter";

describe("workflowFilterSchema", () => {
  it("trims a valid query", () => {
    expect(workflowFilterSchema.parse({ query: "  training  " })).toEqual({ query: "training" });
  });

  it("rejects queries longer than 100 characters", () => {
    expect(workflowFilterSchema.safeParse({ query: "a".repeat(101) }).success).toBe(false);
  });
});

