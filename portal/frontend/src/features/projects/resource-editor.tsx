import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { Check, Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MetricHelp } from "../infrastructure/metric-help"
import { fields, max, presets, toInputs, type Field, type Inputs, type Preset } from "./quota-input"

export function ResourceEditor({ inputs, errors, preset, ceilings, change, advanced, toggle }: {
  ceilings: Partial<Record<Field, number>>
  inputs: Inputs; errors: Partial<Record<Field, string>>; preset: Preset
  change: (inputs: Inputs, preset: Preset) => void
  advanced: boolean
  toggle: (enabled: boolean) => void
}) {
  function stepper(key: Field) {
    const { label, scale, increment } = fields[key]
    const ceiling = Math.min(max, ceilings[key] ?? max)
    const current = Math.round(Number(inputs[key]) * scale)
    const update = (value: string) => change({ ...inputs, [key]: value }, "Custom")
    function adjust(direction: number) {
      const next = Math.min(Math.max(1, ceiling), Math.max(1, current + increment * direction))
      update(String(next / scale))
    }
    return <div className="min-w-0">
      <div className="flex items-center rounded-md border bg-background shadow-xs">
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0"
          disabled={current <= 1} aria-label={"Decrease " + label} onClick={() => adjust(-1)}><Minus /></Button>
        <Input type="number" required step="any" min={1/scale} max={ceiling/scale}
          inputMode={scale === 1 ? "numeric" : "decimal"} value={inputs[key]} aria-label={label}
          aria-invalid={!!errors[key]} aria-describedby={errors[key] ? key + "-error" : undefined}
          className="border-0 px-0 text-center tabular-nums shadow-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          onChange={e => update(e.target.value)}
          onKeyDown={e => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault()
              adjust(e.key === "ArrowUp" ? 1 : -1)
            }
          }} />
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0"
          disabled={current >= ceiling} aria-label={"Increase " + label} onClick={() => adjust(1)}><Plus /></Button>
      </div>
      {errors[key] && <p id={key + "-error"} className="mt-1 text-xs text-destructive">{errors[key]}</p>}
    </div>
  }
  const manual = preset === "Custom" || advanced || Object.keys(errors).length > 0
  return <div className="col-span-full min-w-0 space-y-4">
    <fieldset className="min-w-0">
      <legend className="mb-2 font-medium">Development resources</legend>
      <div className="grid grid-cols-2 gap-2 @2xl/main:grid-cols-4">
        {([...Object.keys(presets), "Custom"] as Preset[]).map(name => {
          const q = name === "Custom" ? null : presets[name]
          const exceeds = q && (q.cpuRequestMillis > (ceilings.cpuRequestMillis ?? max)
            || q.memoryRequestMiB > (ceilings.memoryRequestMiB ?? max))
          return <button disabled={!!exceeds} key={name} type="button" aria-pressed={preset === name}
            className="focus-ring disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer rounded-lg border p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5"
            onClick={() => change(q ? toInputs(q) : inputs, name)}>
            <span className="flex items-center justify-between font-medium">{name}{preset === name && <Check className="size-4 text-primary" />}</span>
            <span className="text-xs text-muted-foreground">{q ?
              `${cpuLabel(q.cpuRequestMillis/1000)} · ${memoryLabel(q.memoryRequestMiB*2**20)} · ${q.pods} pods` : "Set your own quotas"}</span>
            {exceeds && <span className="block text-xs">Exceeds budget</span>}
          </button>
        })}
      </div>
    </fieldset>
    {manual && <>
      <div className="grid gap-3 @xl/main:grid-cols-3">
        {(["cpuRequestMillis","memoryRequestMiB","pods"] as const).map(key =>
          <div key={key} className="min-w-0 space-y-2">
            <div className="font-medium">{fields[key].label}</div>
            {stepper(key)}
          </div>)}
      </div>
      <div className="rounded-lg border p-3">
        <div className="flex flex-wrap items-center gap-1">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={advanced} onChange={e => toggle(e.target.checked)} />
            Set separate limits
          </label>
          <MetricHelp label="About requests and limits">Requests count against the project budget. Limits cap the sum of workload limits. Quotas do not reserve node capacity or set individual container defaults.</MetricHelp>
        </div>
        <p className="text-xs text-muted-foreground">{advanced
          ? "Higher limits allow workloads to use spare capacity. Only requests count against the budget."
          : "CPU and memory limits match requests."}</p>
        {advanced && <div className="mt-3 grid gap-3 @xl/main:grid-cols-2">
          {(["cpuLimitMillis","memoryLimitMiB"] as const).map(key =>
            <div key={key} className="space-y-2">
              <div className="font-medium">{fields[key].label}</div>
              {stepper(key)}
            </div>)}
        </div>}
      </div>
    </>}
  </div>
}
