import { Button } from "@/components/ui/button"
export function Pagination({
  page,
  more,
  go,
  compact,
}: {
  compact?: boolean
  page: number
  more?: boolean
  go: (page: number) => void
}) {
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => go(page - 1)}>
        Previous{compact && <span className="sr-only"> page</span>}
      </Button>
      <span className={compact ? "sr-only" : undefined} aria-live="polite">
        Page {page}
      </span>
      <Button type="button" variant="outline" size="sm" disabled={!more} onClick={() => go(page + 1)}>
        Next{compact && <span className="sr-only"> page</span>}
      </Button>
    </>
  )
}
