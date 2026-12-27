const messages: Record<string, string> = {
  Unschedulable: "Waiting for a suitable node. Check project events for scheduling constraints.",
  ImagePullBackOff: "The image could not be downloaded. Check its version and registry access.",
  ErrImagePull: "The image could not be downloaded. Check its version and registry access.",
  CrashLoopBackOff: "The application keeps restarting. Check the previous container logs.",
  OOMKilled: "The container ran out of memory. Review memory usage and limits.",
  CreateContainerConfigError: "The container configuration is incomplete. Check the referenced settings and secrets.",
  ContainerCreating: "Preparing the container and connecting storage.",
}

export function podSummary(reason: string, causes: string[] = []) {
  const resources = ["cpu", "memory", "gpu"].filter(key => causes.includes(key))
    .map(key => key === "memory" ? key : key.toUpperCase())
  return causes.includes("storage")
    ? "Waiting for storage. Check the volume claim in Resources."
    : resources.length
      ? `The scheduler reported insufficient ${resources.join(" or ")}. Free resources or try a smaller configuration.`
      : messages[reason]
}

export function PodIssue({ reason, causes }: { reason?: string | null; causes?: string[] }) {
  if (!reason) return null
  const help = podSummary(reason, causes)
  if (!help) return <p className="text-xs text-muted-foreground">{reason}</p>
  return <div className="space-y-1 text-xs">
    <p>{help}</p>
    <details className="text-muted-foreground">
      <summary className="cursor-pointer">Technical details</summary>
      <code>{reason}</code>
    </details>
  </div>
}
