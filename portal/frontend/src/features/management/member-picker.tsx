import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/common/pagination"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { directoryQuery, type Group } from "./directory-query"
import { row, useSearchTerm } from "./common"
export function MemberPicker({ draft, set }: { draft: Group; set: (g: Group) => void }) {
  const [q, search] = useState("")
  const [page, go] = useState(1)
  const query = useDashboardQuery(directoryQuery(useSearchTerm(q), page))
  const label = "Find members"
  return (
    <>
      <Input
        aria-label={label}
        placeholder={label}
        maxLength={100}
        value={q}
        onChange={(event) => {
          search(event.target.value)
          go(1)
        }}
      />
      {(page > 1 || query.data?.more) && (
        <div className={row}>
          <Pagination page={page} more={query.data?.more} go={go} />
        </div>
      )}
      <QueryFeedback query={query} />
      {query.data?.users.map((u) => (
        <label key={u.id} className={row}>
          <input
            type="checkbox"
            checked={draft.subjects.includes(u.id)}
            onChange={(e) =>
              set({
                ...draft,
                subjects: e.target.checked
                  ? [...draft.subjects, u.id]
                  : draft.subjects.filter((id) => id !== u.id),
              })
            }
          />
          {u.username}
        </label>
      ))}
      {query.data?.users.length === 0 && <EmptyState message="No matching users." />}
    </>
  )
}
