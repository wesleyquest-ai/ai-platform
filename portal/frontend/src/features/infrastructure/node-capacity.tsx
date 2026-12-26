import { nodeRemaining } from "./pool"
import type { InfrastructureNode } from "./api"
import { metrics } from "./utilization"

export function remaining(node: InfrastructureNode, metric: typeof metrics[number]) {
  const value = nodeRemaining(node, metric.key)
  return value == null ? "—" : metric.format(value)
}

export function NodeCapacity({ nodes }: { nodes: InfrastructureNode[] }) {
  return <details className="mt-3 border-t pt-3 text-sm">
    <summary className="cursor-pointer font-medium">Node capacity ({nodes.length})</summary>
    <p className="my-2 text-xs text-muted-foreground">Estimated remaining resources after scheduled container requests. Each pod must fit on one node. A dash indicates missing metrics or an ineligible node.</p>
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <thead><tr><th>Node</th><th>State</th><th>CPU left</th><th>Memory left</th></tr></thead>
        <tbody>{nodes.map(node => <tr key={node.name} className="border-t">
          <td className="py-2 pr-3">{node.name}</td>
          <td>{node.cordoned ? "Cordoned" : node.ready === false ? "Not ready" :
            node.ready && node.cordoned === false ? "Ready" : "Unknown"}</td>
          {metrics.map(metric => <td key={metric.key}>{remaining(node, metric)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </details>
}
