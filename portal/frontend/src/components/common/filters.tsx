import { useId, useRef, useState } from "react"
import { Check, ChevronDown, Search, X } from "lucide-react"
import { Popover } from "radix-ui"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

type Option = readonly [string, string]
type Props = {
  label: string
  value: string
  options: readonly Option[]
  onChange: (value: string) => void
  disabled?: boolean
  searchable?: boolean
  currentLabel?: string
  searchLabel?: string
  className?: string
}

export const environments = [
  ["dev", "Development"],
  ["prod", "Production"],
] as const
export function choices(values: string[]): Option[] {
  return values.map((value) => [value, value])
}

export function ScopeFilters({
  environment,
  project,
  projects,
  change,
}: {
  environment: string
  project: string
  projects?: string[]
  change: (key: string, value: string) => void
}) {
  return (
    <>
      <Choice
        label="Environment"
        value={environment}
        onChange={(v) => change("env", v)}
        options={[["", "All environments"], ...environments]}
      />
      {projects && (
        <Choice
          searchable
          label="Project"
          value={project}
          onChange={(v) => change("project", v)}
          options={[["", "All projects"], ...choices([...new Set(projects)].sort())]}
        />
      )}
    </>
  )
}

export function Choice(props: Props) {
  const { label, value, options, onChange, disabled, className } = props
  if (props.searchable) return <SearchChoice {...props} />
  return (
    <Select value={"v" + value} onValueChange={(key) => onChange(key.slice(1))} disabled={disabled}>
      <SelectTrigger aria-label={label} className={"min-w-0 max-w-full bg-card *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate " + (className ?? "")}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-72 max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
        {options.map(([key, text]) => (
          <SelectItem key={key} value={"v" + key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function SearchChoice({ searchLabel, currentLabel, label, value, options, onChange, disabled, className }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const rows = options.filter(([, text]) => text.toLowerCase().includes(query.trim().toLowerCase()))
  const current = currentLabel ?? options.find(([key]) => key === value)?.[1] ?? (value || label)
  function choose(key: string) {
    onChange(key)
    setOpen(false)
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setQuery("")
        setIndex(
          Math.max(
            0,
            options.findIndex(([key]) => key === value),
          ),
        )
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          disabled={disabled}
          aria-label={label + " · " + current}
          variant="outline"
          className={
            "max-w-full justify-between border-input bg-card px-3 font-normal " + (className ?? "max-w-60")
          }
        >
          <span className="truncate">{current}</span>
          <ChevronDown className="opacity-50" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          onOpenAutoFocus={() => document.getElementById(id + index)?.scrollIntoView({ block: "nearest" })}
          align="start"
          sideOffset={4}
          collisionPadding={12}
          aria-label={label}
          className="z-50 w-72 max-w-[calc(100vw-24px)] rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-md"
        >
          <Input
            autoComplete="off"
            role="combobox"
            aria-label={searchLabel ?? "Find " + label}
            aria-controls={id}
            aria-expanded={open}
            aria-autocomplete="list"
            aria-activedescendant={rows[index] ? id + index : undefined}
            placeholder={searchLabel ?? "Find " + label.toLowerCase()}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              document.getElementById(id)?.scrollTo({ top: 0 })
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === "Enter") {
                e.preventDefault()
                if (rows[index]) choose(rows[index][0])
              }
              if (["ArrowUp", "ArrowDown"].includes(e.key) && rows.length) {
                e.preventDefault()
                const next = (index + (e.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length
                setIndex(next)
                document.getElementById(id + next)?.scrollIntoView({ block: "nearest" })
              }
            }}
          />
          <div role="listbox" id={id} aria-label={label} className="mt-1 max-h-[min(14rem,40vh)] overflow-y-auto">
            {rows.map(([key, text], i) => (
              <div
                role="option"
                aria-selected={key === value}
                key={key}
                id={id + i}
                className={
                  "flex cursor-pointer items-center gap-2 rounded px-2 py-2 break-all " +
                  (i === index ? "bg-accent text-accent-foreground" : "")
                }
                onPointerMove={() => setIndex(i)}
                onClick={() => choose(key)}
              >
                <Check aria-hidden className={"size-4 shrink-0 " + (key === value ? "" : "invisible")} />
                {text}
              </div>
            ))}
          </div>
          {!rows.length && (
            <p role="status" className="p-3 text-muted-foreground">
              No matches
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function SearchField({
  label,
  value,
  onChange,
  maxLength,
  placeholder,
}: {
  label: string
  value: string
  onChange: (s: string) => void
  placeholder?: string
  maxLength?: number
}) {
  const input = useRef<HTMLInputElement>(null)
  // Router transitions can lag behind keystrokes in a controlled input.
  const [draft, setDraft] = useState(value)
  const [previous, setPrevious] = useState(value)
  if (previous !== value) {
    setPrevious(value)
    setDraft(value)
  }
  function change(next: string) {
    setDraft(next)
    onChange(next)
  }
  return (
    <div className="relative w-full min-w-0 sm:flex-[1_1_16rem]">
      <Search aria-hidden className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
      <Input
        ref={input}
        type="search"
        className="bg-card px-9 [&::-webkit-search-cancel-button]:hidden"
        placeholder={placeholder ?? label}
        aria-label={label}
        value={draft}
        maxLength={maxLength}
        onChange={(e) => change(e.target.value)}
      />
      {draft && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={"Clear " + label.toLowerCase()}
          className="absolute right-1 top-1 size-7 text-muted-foreground"
          onClick={() => {
            change("")
            input.current?.focus()
          }}
        >
          <X />
        </Button>
      )}
    </div>
  )
}

export function ClearFilters({ clear }: { clear: () => void }) {
  return (
    <Button type="button" variant="ghost" onClick={clear}>
      <X />
      Clear filters
    </Button>
  )
}
