import { Blocks } from "lucide-react"
import airflow from "@/assets/services/apacheairflow.svg"
import argocd from "@/assets/services/argo.svg"
import grafana from "@/assets/services/grafana.svg"
import mlflow from "@/assets/services/mlflow.svg"

const logos: Record<string, string> = { airflow, argocd, grafana, mlflow }
export function ServiceIcon({ id }: { id: string }) {
  return logos[id] ? <img className="size-6 dark:invert" src={logos[id]} alt="" /> : <Blocks size={20} />
}
