import { Button } from "@/components/ui/button"
export function Pagination({ page, more, go }: { page: number; more?: boolean; go: (page: number) => void }) {
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => go(page - 1)}>
        Previous
      </Button>
      <span aria-live="polite">Page {page}</span>
      <Button type="button" variant="outline" size="sm" disabled={!more} onClick={() => go(page + 1)}>
        Next
      </Button>
    </>
  )
}
