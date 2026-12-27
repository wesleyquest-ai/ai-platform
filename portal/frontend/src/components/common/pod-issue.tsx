import { Diagnosis } from "./diagnosis"

const messages: Record<string, string> = {
  Pending:"Check pod events for node placement and storage readiness.",
  FailedScheduling:"Check available resources on a single eligible node and review scheduling constraints.",
  FailedCreatePodSandBox:"Check node networking and the container runtime with the platform administrator.",
  Evicted:"Check node pressure and resource requests before restarting.",
  CreateContainerError:"Check volume mounts and the container configuration in pod events.",
  RunContainerError:"Check the entrypoint and permissions in pod events.",
  Unschedulable: "Waiting for a suitable node. Check project events for scheduling constraints.",
  ImagePullBackOff: "The image could not be downloaded. Check its version and registry access.",
  ErrImagePull: "The image could not be downloaded. Check its version and registry access.",
  CrashLoopBackOff: "The application keeps restarting. Check the previous container logs.",
  OOMKilled: "The container ran out of memory. Review memory usage and limits.",
  CreateContainerConfigError: "The container configuration is incomplete. Check the referenced settings and secrets.",
  FailedMount: "The volume could not be mounted. Check storage and pod events.",
  FailedAttachVolume: "Storage could not attach to this node. Check the volume claim and pod events.",
  InvalidImageName: "Check the image repository and tag before deploying again.",
  PodInitializing: "Waiting for initialization to complete.",
  ContainerCreating: "Preparing the container and connecting storage.",
}

export function canReadContainerLogs(reason?:string|null,causes?:string[]){
 return !storageIssue(reason,causes)&&!["Unschedulable","FailedScheduling","FailedCreatePodSandBox","Pending","PodInitializing","ContainerCreating","CreateContainerError","ImagePullBackOff","ErrImagePull","InvalidImageName","CreateContainerConfigError"].includes(reason??"")
}
export function storageIssue(reason?:string|null, causes:string[]=[]) {
  return causes.includes("storage") || reason==="FailedMount" || reason==="FailedAttachVolume"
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

export function PodIssue({ reason, causes, canViewLogs = true }: { reason?: string | null; causes?: string[]; canViewLogs?: boolean }) {
  if ((!reason && !causes?.length) || reason==="Completed") return null
  const help = reason==="CrashLoopBackOff" && !canViewLogs
    ? "The application keeps restarting. Review events or ask a project owner to check previous logs."
    : podSummary(reason??"", causes) ?? "Check pod events for the latest failure."

  return <Diagnosis help={help} technical={[reason,...(causes??[])].filter(Boolean).join(" · ")}/>
}
