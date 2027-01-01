import { Input } from "@/components/ui/input"
import { fields, max, type Field, type Inputs } from "./quota-input"
export function ProductionFields({
  values,
  errors,
  storage,
  claims,
  update,
  setStorage,
}: {
  values: Inputs
  errors: Partial<Record<Field, string>>
  storage: string
  claims?: number
  update: (inputs: Inputs) => void
  setStorage: (value: string) => void
}) {
  return (
    <section className="col-span-full grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
      <div className="col-span-full space-y-1">
        <h3 className="font-semibold">Production resources</h3>
        <p className="text-xs text-muted-foreground">
          Separate namespace and quotas. Project deletion is blocked while production is configured.
        </p>
      </div>
      {(Object.keys(fields) as Field[]).map((key) => (
        <label className="space-y-1" key={key}>
          {fields[key].label}
          <Input
            inputMode="decimal"
            required
            value={values[key]}
            aria-invalid={!!errors[key]}
            onChange={(e) => {
              update({ ...values, [key]: e.target.value })
            }}
          />
          {errors[key] && <span className="text-xs text-destructive">{errors[key]}</span>}
        </label>
      ))}
      <label className="space-y-1">
        Storage (GiB)
        <Input
          type="number"
          min={1}
          max={max}
          required
          value={storage}
          onChange={(e) => setStorage(e.target.value)}
        />
        <span className="text-xs text-muted-foreground">
          Up to {claims} PVCs. No volumes created automatically.
        </span>
      </label>
    </section>
  )
}
