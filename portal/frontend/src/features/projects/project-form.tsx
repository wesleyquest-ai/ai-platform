import { ProductionFields } from "./production-fields"
import { ProjectSaved } from "./project-saved"
import { ProjectIdentity } from "./project-identity"
import type { Editor } from "./project-manager"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { useDevelopmentQuota } from "./use-development-quota"
import { ProjectReview } from "./project-review"
import { NodeCapacity } from "../infrastructure/node-capacity"
import { DeleteProject } from "./deletions"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { useMutation } from "@tanstack/react-query"
import { useState, type FormEvent } from "react"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { combined, defaults, type Options } from "./management-api"
import { CapacityPreview } from "./capacity-preview"

import { ResourceEditor } from "./resource-editor"
import { parseQuota, toInputs } from "./quota-input"

import { buildChange, validateId, submit, type Change } from "./project-change"
import { validateCapacity, validStorage } from "./project-validation"
import { useProjectCapacity } from "./use-project-capacity"

export function ProjectForm({
  options,
  close,
  editor,
}: {
  options: Options
  editor: Editor
  close: () => void
}) {
  // Freeze the reviewed version while editing. The API checks it against the current catalog.
  const [projects] = useState(options.projects)
  const { mode, id: selected } = editor
  const action = mode === "create" || mode === "delete" ? mode : "update"
  const previous = action === "create" ? undefined : projects[selected]
  const initial = previous?.development ?? defaults
  const original = combined(initial, previous?.production)
  const prodOnly = mode === "production"
  const [enableProduction, setEnableProduction] = useState(prodOnly)
  const [prodInputs, setProdInputs] = useState(() => toInputs(previous?.production ?? initial))
  const [prodStorage, setProdStorage] = useState(
    String(previous?.production?.storageQuota.requestsGi ?? previous?.storageQuota?.requestsGi ?? 30),
  )
  const prod = parseQuota(prodInputs)
  const [storageInput, setStorage] = useState<string>()
  const [projectId, setProjectId] = useState("")
  const idError = mode === "create" ? validateId(projectId, options) : undefined
  const {
    inputs,
    preset,
    advanced,
    change,
    quota: development,
    errors: inputErrors,
    valid,
  } = useDevelopmentQuota(initial)

  const production = enableProduction
    ? {
        ...prod.quota,
        storageQuota: {
          requestsGi: Number(prodStorage),
          claims: previous?.production?.storageQuota.claims ?? 10,
        },
      }
    : previous?.production
  const total = combined(development, production)
  const [review, setReview] = useState<Change | null>(null)
  const { cluster, reserve, rows, snapshot, minima, allocated, needsCapacity } = useProjectCapacity(
    editor,
    options,
  )
  const { errors, prodErrors, maximum, recovering, reducing, mixedIncrease } = validateCapacity({
    mode,
    rows,
    original,
    total,
    initial,
    development,
    production: enableProduction ? prod.quota : undefined,
    advanced,
    minimum: minima.data,
    usedQuota: allocated.data,
    inputErrors,
    prodInputErrors: prod.errors,
  })
  const unavailable = !rows
  const storage =
    storageInput ??
    String(
      previous?.storageQuota?.requestsGi ?? (mode === "create" ? (minima.data?.defaultStorageGi ?? "") : ""),
    )
  const claims = previous?.storageQuota?.claims ?? minima.data?.defaultClaims
  const storageRequired = mode === "create" || !!previous?.storageQuota
  const invalidStorage =
    needsCapacity && (storageRequired || storage !== "") && (!claims || !validStorage(storage))
  const invalidProduction =
    enableProduction && (Object.keys(prodErrors).length > 0 || !validStorage(prodStorage))
  const blocked =
    invalidProduction ||
    invalidStorage ||
    !!idError ||
    !!mixedIncrease ||
    !valid ||
    Object.keys(errors).length > 0 ||
    (needsCapacity && (unavailable || !minima.isSuccess)) ||
    (reducing && !allocated.isSuccess)
  const guard = useDraftGuard()
  const mutation = useMutation({ mutationFn: submit, retry: false, onSuccess: guard.finish })
  if (!mutation.data && selected && !previous)
    return (
      <p>
        Project missing from catalog.{" "}
        <Button variant="outline" onClick={close}>
          Close
        </Button>
      </p>
    )
  if (mode === "delete" && previous)
    return previous.production ? (
      <p role="alert">
        Deletion is blocked while production is configured. Decommission production separately.
      </p>
    ) : (
      <DeleteProject project={previous} enabled={options.enabled} close={close} />
    )
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const id = mode === "create" ? projectId : selected
    if (blocked || mutation.isPending || !options.enabled) return
    if (review) {
      mutation.mutate(review)
      return
    }
    const storageQuota =
      needsCapacity && storage && claims ? { requestsGi: Number(storage), claims } : previous?.storageQuota
    const change = buildChange(editor, id, form, previous, { storageQuota, production, development })
    if (mode === "create") setReview(change)
    else mutation.mutate(change)
  }
  if (mutation.data) return <ProjectSaved result={mutation.data} change={mutation.variables} close={close} />
  return (
    <form onChangeCapture={guard.edit} onSubmit={send}>
      {guard.prompt}
      <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-4 text-sm">
        {review?.project && (
          <section className="space-y-3 rounded-lg border p-4">
            <ProjectReview project={review.project} />
            <p className="text-muted-foreground">Assign roles in Members once the project is active.</p>
            {rows && <CapacityPreview rows={rows} draft={total} />}
            {blocked && (
              <p role="alert">{idError ?? "Capacity or policy changed. Go back to check the quota."}</p>
            )}
          </section>
        )}
        <div className={review ? "hidden" : "grid gap-4 sm:grid-cols-2"} key={action + selected}>
          <ProjectIdentity
            previous={previous}
            projectId={projectId}
            setProjectId={setProjectId}
            idError={idError}
            showName={!prodOnly && mode !== "resources"}
          />
          {mode !== "edit" && (
            <>
              {options.enabled && (
                <div className="col-span-full space-y-2 empty:hidden">
                  {minima.isError && <ErrorState error={minima.error} retry={() => void minima.refetch()} />}
                  {minima.isPending && <LoadingState />}
                  {mode === "resources" && allocated.isError && (
                    <div role="status">
                      Current allocation unavailable. Quota reductions are disabled.
                      <Button type="button" variant="outline" onClick={() => void allocated.refetch()}>
                        Retry
                      </Button>
                    </div>
                  )}
                  {mode === "resources" && allocated.isSuccess && (
                    <div className="rounded-lg bg-muted/50 p-3">
                      <h3 className="mb-1 font-medium">Currently allocated · Requests / limits</h3>
                      <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted-foreground tabular-nums">
                        <span>
                          CPU {cpuLabel(allocated.data.cpuRequestMillis / 1000)} /{" "}
                          {cpuLabel(allocated.data.cpuLimitMillis / 1000)}
                        </span>
                        <span>
                          Memory {memoryLabel(allocated.data.memoryRequestMiB * 2 ** 20)} /{" "}
                          {memoryLabel(allocated.data.memoryLimitMiB * 2 ** 20)}
                        </span>
                        <span>{allocated.data.pods} Pods</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {rows && (
                <div className="col-span-full rounded-lg border bg-muted/30 p-4">
                  <h2 className="font-medium">
                    Available request budget {previous && "including current allocation"}
                  </h2>
                  <div className="mt-2 flex flex-wrap gap-x-8 gap-y-1">
                    {rows.map((r) => (
                      <span key={r.field}>
                        {r.label} · <strong>{r.maximum(maximum(r))}</strong>
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Project quotas span nodes. Each Pod must fit on one node.
                  </p>
                  {snapshot && <NodeCapacity nodes={snapshot.nodes} />}
                </div>
              )}
              {recovering && (
                <p role="alert" className="col-span-full text-sm text-warning">
                  The pool is over budget. You can reduce quotas in stages. Increases require the full
                  allocation to fit.
                </p>
              )}
              {!prodOnly && (
                <>
                  <ResourceEditor
                    ceilings={Object.fromEntries(
                      (rows ?? []).map((r) => [
                        r.request,
                        Math.max(0, maximum(r) - (production?.[r.request] ?? 0)),
                      ]),
                    )}
                    inputs={inputs}
                    errors={errors}
                    preset={preset}
                    advanced={advanced}
                    toggle={(enabled) => {
                      change(inputs, "Custom", enabled)
                      mutation.reset()
                    }}
                    change={(next, name) => {
                      guard.edit()
                      change(next, name)
                      mutation.reset()
                    }}
                  />
                  <div className="col-span-full grid gap-1">
                    <label htmlFor="storage-gi">Storage (GiB)</label>
                    <Input
                      id="storage-gi"
                      type="number"
                      min={1}
                      max={2147483647}
                      step={1}
                      required={storageRequired}
                      value={storage}
                      placeholder="No quota"
                      aria-describedby="storage-hint"
                      onChange={(event) => {
                        setStorage(event.target.value)
                        mutation.reset()
                      }}
                    />
                    <p id="storage-hint" className="text-xs text-muted-foreground">
                      {storage && claims
                        ? `Up to ${claims} PVCs, including shared volumes. Applies to requests. Disk usage is measured separately.`
                        : storageRequired
                          ? "Enter a positive whole number in GiB."
                          : "Leave blank to keep the current unlimited quota."}
                    </p>
                  </div>
                </>
              )}
              {mode === "create" && (
                <label className="col-span-full flex items-center gap-2 border-t pt-4 font-medium">
                  <input
                    type="checkbox"
                    checked={enableProduction}
                    onChange={(e) => setEnableProduction(e.target.checked)}
                  />
                  Enable production environment
                </label>
              )}
              {enableProduction && (
                <ProductionFields
                  values={prodInputs}
                  errors={prodErrors}
                  storage={prodStorage}
                  claims={production?.storageQuota.claims}
                  update={(values) => {
                    setProdInputs(values)
                    mutation.reset()
                  }}
                  setStorage={(value) => {
                    setProdStorage(value)
                    mutation.reset()
                  }}
                />
              )}
              {!review && (
                <div className="col-span-full">
                  {cluster.isPending || reserve.isPending ? (
                    <LoadingState />
                  ) : unavailable ? (
                    <div role="alert" className="flex flex-wrap items-center gap-3">
                      Project pool unavailable. Check the cluster capacity and GitOps configuration.
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          void cluster.refetch()
                          void reserve.refetch()
                        }}
                      >
                        Retry
                      </Button>
                    </div>
                  ) : (
                    <CapacityPreview
                      rows={rows}
                      draft={valid && !invalidProduction ? total : null}
                      previous={previous ? original : undefined}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </div>
        {!options.enabled && <p>Read only. GitOps writing is not configured.</p>}
        {mutation.error && (
          <p role="alert" className="text-destructive">
            {mutation.error.message}
          </p>
        )}
        <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-card py-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (review) {
                setReview(null)
                mutation.reset()
              } else close()
            }}
          >
            {review ? "Back" : "Cancel"}
          </Button>
          <Button type="submit" disabled={!options.enabled || mutation.isPending || blocked}>
            {mutation.isPending
              ? "Saving…"
              : action === "create"
                ? review
                  ? "Create project"
                  : "Review project"
                : "Save changes"}
          </Button>
        </div>
      </fieldset>
    </form>
  )
}
