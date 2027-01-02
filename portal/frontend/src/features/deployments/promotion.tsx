import { SubmissionWarning } from "@/components/operations/change-guidance"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { canManageServices } from "@/config/navigation"
import { ReviewForm, type Plan, type Resources, type Version } from "./promotion-review"
import { runtimeRows, payload } from "@/components/common/runtime-fields"
import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { sessionQuery } from "../auth/api"
import { useServiceProgress } from "./service-operations"
import type { Release } from "./api"

export function Promote({ row }: { row: Release }) {
  const user = useQuery(sessionQuery).data?.user
  const [open, setOpen] = useState(false)
  if (
    !row.managed ||
    !row.production_configured ||
    row.environment !== "dev" ||
    !canManageServices(user, row.project)
  )
    return null
  const reason =
    row.sync !== "Synced"
      ? "Wait for sync"
      : row.health !== "Healthy" || (row.state && row.state !== "Healthy")
        ? "Service must be healthy"
        : !row.ready || row.ready !== row.desired
          ? "Waiting for ready pods"
          : ""
  return (
    <>
      <Button size="sm" variant="outline" disabled={!!reason} onClick={() => setOpen(true)}>
        Promote
      </Button>
      {reason && <p className="mt-1 text-xs text-muted-foreground">{reason}</p>}
      {open && <Review row={row} close={() => setOpen(false)} />}
    </>
  )
}

function Review({ row, close }: { row: Release; close: () => void }) {
  const guard = useDraftGuard()
  const path = "/projects/" + row.project + "/promotions/" + row.service
  const plan = useQuery({
    ...apiQuery<Plan>(path),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const progress = useServiceProgress()
  const [rows, setRows] = useState(() => runtimeRows())
  const save = useMutation({
    retry: false,
    mutationFn: async ({
      data,
      resources,
      release,
    }: {
      data: Plan
      resources: Resources
      release?: Version
    }) => {
      const { head, uid, digest, production_uid, application } = data
      const response = await postApi(
        path,
        {
          ...release,
          head,
          uid,
          digest,
          production_uid,
          confirmation: application,
          runtime: production_uid ? undefined : payload(rows),
          resources: production_uid ? null : resources,
        },
        "Check GitOps before retrying.",
      )
      return response.json() as Promise<{ operation_id: string }>
    },
    onSuccess: (result) => {
      guard.finish()
      close()
      progress(result)
    },
  })
  return (
    <Sheet
      open
      onOpenChange={(v) => {
        if (!v && !save.isPending) guard.request(close)
      }}
    >
      <SheetContent
        className="w-full gap-5 overflow-y-auto p-6 text-sm sm:max-w-xl [overflow-wrap:anywhere]"
        showCloseButton={!save.isPending}
      >
        {guard.prompt}
        <SheetTitle>Promote to production</SheetTitle>
        <SheetDescription>
          {row.project} · {row.service} · Development to Production
        </SheetDescription>
        <SubmissionWarning error={save.error} resource="deployment" project={row.project} />
        {plan.isFetching ? (
          <LoadingState />
        ) : plan.isError ? (
          <ErrorState error={plan.error} retry={() => void plan.refetch()} />
        ) : (
          plan.data && (
            <ReviewForm
              rows={rows}
              setRows={(value) => {
                guard.edit()
                setRows(value)
              }}
              edit={guard.edit}
              key={plan.data.head}
              data={plan.data}
              pending={save.isPending}
              submit={(resources, release) => save.mutate({ data: plan.data, resources, release })}
              error={save.error}
              close={() => guard.request(close)}
            />
          )
        )}
      </SheetContent>
    </Sheet>
  )
}
