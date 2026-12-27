import { Star } from "lucide-react"
export function Pin({ label, pinned, toggle }: { label: string; pinned: boolean; toggle: () => void }) {
  const action = (pinned ? "Unpin " : "Pin ") + label
  return (
    <button
      type="button"
      title={action}
      className="focus-ring mr-1 inline-flex size-7 items-center justify-center rounded hover:bg-accent align-middle"
      aria-pressed={pinned}
      aria-label={action}
      onClick={toggle}
    >
      <Star className={pinned ? "size-4 fill-current text-primary" : "size-4 text-muted-foreground"} />
    </button>
  )
}
