import { eligible, nodeRemaining } from "./pool"
import type { InfrastructureNode } from "./api"
import { metrics } from "./utilization"

export function remaining(node: InfrastructureNode, metric: typeof metrics[number]) {
  const value = nodeRemaining(node, metric.key)
  return value == null ? "—" : metric.format(value)
}

export function NodeCapacity({ nodes }: { nodes: InfrastructureNode[] }) {
  const ready = nodes.filter(eligible)
  return <details className="mt-3 border-t pt-3 text-sm">
    <summary className="cursor-pointer font-medium">Node capacity ({nodes.length})</summary>
    <p className="my-2 text-xs text-muted-foreground">Estimated remaining resources after scheduled container requests. Each pod must fit on one node. A dash indicates missing metrics or an ineligible node.</p>
    {ready.length > 0 && <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {metrics.map(metric => {
        const values = ready.map(node => nodeRemaining(node, metric.key))
        if (values.includes(null)) return null
        const best = values.reduce<number>((index, value, i) => (value ?? 0) > (values[index] ?? 0) ? i : index, 0)
        return <span key={metric.key}>Most {metric.title} left · <strong>{remaining(ready[best],metric)}</strong> on {ready[best].asset_id || ready[best].name}</span>
      })}
    </div>}
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <thead><tr><th>Node</th><th>State</th><th>CPU left</th><th>Memory left</th></tr></thead>
        <tbody>{nodes.map(node => <tr key={node.name} className="border-t">
          <td className="py-2 pr-3">{node.asset_id || node.name}</td>
          <td>{node.cordoned ? "Cordoned" : node.ready === false ? "Not ready" :
            node.ready && node.cordoned === false ? "Ready" : "Unknown"}</td>
          {metrics.map(metric => <td key={metric.key}>{remaining(node, metric)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </details>
}
