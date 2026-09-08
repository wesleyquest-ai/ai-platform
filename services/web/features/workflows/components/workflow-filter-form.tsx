"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { workflowFilterSchema, type WorkflowFilter } from "@/features/workflows/schemas/workflow-filter";

export function WorkflowFilterForm({ defaultQuery }: { defaultQuery: string }) {
  const router = useRouter();
  const form = useForm<WorkflowFilter>({ resolver: zodResolver(workflowFilterSchema), defaultValues: { query: defaultQuery } });

  function submit(values: WorkflowFilter) {
    const parameters = new URLSearchParams();
    if (values.query) parameters.set("query", values.query);
    router.replace(parameters.size > 0 ? `/workflows?${parameters.toString()}` : "/workflows");
  }

  return (
    <form className="flex max-w-xl items-end gap-2" onSubmit={form.handleSubmit(submit)}>
      <div className="flex-1 space-y-2">
        <Label htmlFor="workflow-query">Workflow 검색</Label>
        <Input id="workflow-query" placeholder="이름 또는 deployment" aria-invalid={Boolean(form.formState.errors.query)} {...form.register("query")} />
        {form.formState.errors.query ? <p className="text-xs text-destructive">{form.formState.errors.query.message}</p> : null}
      </div>
      <Button type="submit"><Search aria-hidden="true" className="size-4" />검색</Button>
    </form>
  );
}

