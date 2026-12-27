import { Circle, CircleCheck, CircleX, LoaderCircle } from "lucide-react"
import { elapsed, type Entry, type Operation } from "./api"
const notes: Record<string, string> = {
  commit: "Checking the request and writing to GitOps",
  sync: "Waiting for the catalog and cluster quota to match",
  freeze: "Checking deletion safeguards",
  drain: "Waiting for workloads to stop",
  release: "Checking storage and releasing deletion guards",
  purge: "Waiting for GitOps removal",
  verify: "Waiting for namespace and policy cleanup",
}
const labels: Record<string, string> = {
  commit: "Commit project definition",
  sync: "Verify catalog and quota",
  freeze: "Block new workloads and storage",
  drain: "Stop workloads",
  release: "Release deletion guards",
  purge: "Remove GitOps resources",
  verify: "Verify cluster cleanup",
}
export function Steps({ op, events, now }: { op: Operation; events: Entry[]; now: number }) {
  if (op.kind === "workspace") return <WorkspaceSteps op={op}/>
  const registration = op.action === "register" && op.environment === "prod"
  const serviceLabels: Record<string, string> = {
    access: "Check access and target",
    confirm: op.action === "delete" ? "Confirm cleanup" : "Confirm service health",
    commit: "Check request and GitOps revision",
    compare: registration ? "Verify Argo CD registration" : "Synchronize Argo CD",
    rollout: op.action === "delete" ? "Verify resource removal" : "Verify rollout and pod readiness",
  }
  const steps =
    op.kind === "service"
      ? registration
        ? ["access", "commit", "compare"]
        : ["access", "commit", "compare", "rollout", "confirm"]
      : op.kind === "delete"
        ? ["freeze", "drain", "release", "purge", "verify"]
        : ["commit", "sync"]
  const current = op.phase === "done" ? steps.length : steps.indexOf(op.phase)
  const times = [
    op.started_at,
    ...steps
      .slice(1)
      .map(
        (step) => events.find((e) => e.phase === step && (op.kind === "service" || !e.detail))?.occurred_at,
      ),
  ]
  return (
    <section aria-label="Progress">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">Progress</h3>
        <span className="text-xs text-muted-foreground">
          {current} / {steps.length} completed
        </span>
      </div>
      <div className="mb-4 flex gap-1" aria-hidden>
        {steps.map((key, i) => (
          <div
            key={key}
            className={
              "h-1 flex-1 rounded-full " +
              (i < current ? "bg-success" : i === current && op.failure ? "bg-destructive" : "bg-muted")
            }
          />
        ))}
      </div>
      <ol>
        {steps.map((step, i) => {
          const Icon = i < current ? CircleCheck : i > current ? Circle : op.failure ? CircleX : LoaderCircle
          const start = times[i]
          const end = times[i + 1] ?? (op.status === "Running" ? now : op.updated_at)
          return (
            <li key={step} className="relative flex items-start gap-3 pb-4 last:pb-0">
              {i < steps.length - 1 && (
                <span aria-hidden className="absolute left-[7px] top-5 bottom-0 border-l" />
              )}
              <span className="mt-0.5 shrink-0">
                <Icon
                  size={16}
                  className={
                    i < current
                      ? "text-success"
                      : i > current
                        ? "text-muted-foreground"
                        : op.failure
                          ? "text-destructive"
                          : "animate-spin motion-reduce:animate-none text-primary"
                  }
                />
              </span>
              <span className={i > current ? "flex-1 text-muted-foreground" : "flex-1"}>
                <span className="sr-only">
                  {i < current ? "Completed" : i > current ? "Pending" : op.status}{" "}
                </span>
                {op.kind === "service" ? serviceLabels[step] : labels[step]}
                {i === current && !op.failure && (
                  <span className="block text-xs text-muted-foreground">
                    {op.kind === "service" ? events.at(-1)?.detail : notes[step]}
                  </span>
                )}
              </span>
              {start && (
                <time
                  title={new Date(start).toLocaleString()}
                  className="text-xs text-muted-foreground tabular-nums"
                >
                  {elapsed(start, end)}
                </time>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

const workspaceGoals: Record<string,string> = {
  create: "Workspace Pod ready",
  start: "Workspace Pod ready",
  configure: "Settings saved for next start",
  restart: "Replacement Pod ready",
  stop: "Deployment and Pods removed",
  delete: "Workspace resources removed",
}

function WorkspaceSteps({op}:{op:Operation}) {
  if (op.phase === "done") return <p>Request recorded before runtime verification was available.</p>
  const submitted = ["verify","verified","timeout"].includes(op.phase)
  const success = <CircleCheck className="size-4 text-success"/>
  const current = op.failure ? <CircleX className="size-4 text-destructive"/> :
    <LoaderCircle className="size-4 motion-safe:animate-spin"/>
  return <section aria-label="Progress" className="space-y-2">
    <h3 className="font-semibold">Progress</h3>
    <p className="flex items-center gap-2">{submitted ? success : current}Submit workspace request</p>
    {submitted && <p className="flex items-center gap-2">
      {op.phase === "verified" ? success : current}
      {workspaceGoals[op.action ?? ""] ?? "Verify workspace state"}
    </p>}
  </section>
}
