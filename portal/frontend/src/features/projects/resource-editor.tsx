import { Check, Info, Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fields, max, presets, toInputs, type Field, type Inputs, type Preset } from "./quota-input"

function Help({ label, text }: { label: string; text: string }) {
  return <Tooltip>
    <TooltipTrigger type="button" aria-label={label + " help"} className="focus-ring inline-flex align-middle text-muted-foreground">
      <Info className="size-3.5" />
    </TooltipTrigger>
    <TooltipContent className="max-w-64">{text}</TooltipContent>
  </Tooltip>
}

export function ResourceEditor({ inputs, errors, preset, ceilings, change }: {
  ceilings: Partial<Record<Field, number>>
  inputs: Inputs; errors: Partial<Record<Field, string>>; preset: Preset
  change: (inputs: Inputs, preset: Preset) => void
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
  return <div className="col-span-full min-w-0 space-y-4">
    <fieldset className="min-w-0">
      <legend className="mb-2 font-medium">Development preset</legend>
      <div className="grid grid-cols-2 gap-2 @2xl/main:grid-cols-4">
        {([...Object.keys(presets), "Custom"] as Preset[]).map(name => {
          const q = name === "Custom" ? null : presets[name]
          return <button key={name} type="button" aria-pressed={preset === name}
            className="focus-ring cursor-pointer rounded-lg border p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5"
            onClick={() => change(q ? toInputs(q) : inputs, name)}>
            <span className="flex items-center justify-between font-medium">{name}{preset === name && <Check className="size-4 text-primary" />}</span>
            <span className="text-xs text-muted-foreground">{q ?
              `${q.cpuLimitMillis/1000} cores · ${q.memoryLimitMiB/1024} GiB max` : "Set your own quotas"}</span>
          </button>
        })}
      </div>
    </fieldset>
    <div className="grid grid-cols-2 items-start gap-3 @xl/main:grid-cols-[1fr_1fr_1fr]">
      <span className="hidden font-medium @xl/main:block">Resource</span>
      <span className="text-center font-medium">Requests <Help label="Requests" text="Maximum combined resource requests for workloads in this namespace. This quota does not reserve capacity." /></span>
      <span className="text-center font-medium">Limits <Help label="Limits" text="Maximum combined resource limits for workloads in this namespace." /></span>
      <span className="col-span-full self-center @xl/main:col-span-1">CPU (cores)</span>
      {stepper("cpuRequestMillis")}{stepper("cpuLimitMillis")}
      <span className="col-span-full self-center @xl/main:col-span-1">Memory (GiB)</span>
      {stepper("memoryRequestMiB")}{stepper("memoryLimitMiB")}
      <span className="self-center @xl/main:col-span-2">Max Pods</span>{stepper("pods")}
    </div>
  </div>
}
