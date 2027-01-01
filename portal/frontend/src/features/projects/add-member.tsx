import { useSearchTerm } from "@/hooks/use-search-term"
import { Dialog } from "radix-ui"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Pagination } from "@/components/common/pagination"
import { Input } from "@/components/ui/input"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { QueryFeedback } from "@/components/common/feedback"
import { usersQuery } from "../management/users-query"
import { RoleSelect, type Role } from "./role-select"

export function AddMember({
  project,
  admin,
  pending,
  error,
  save,
  close,
}: {
  project: string
  admin: boolean
  pending: boolean
  error?: string
  save: (username: string, role: Role) => void
  close: () => void
}) {
  const [username, setUsername] = useState("")
  const [selected, setSelected] = useState(false)
  const [role, setRole] = useState<Role>("viewer")
  const [page, setPage] = useState(1)
  const { term, searching } = useSearchTerm(username)
  const search = admin && !selected && !!term && !searching
  const accounts = useDashboardQuery({ ...usersQuery(term, page), enabled: search, refetchInterval: false })
  const ready = !!username.trim() && !pending && (!admin || selected)
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !pending) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[min(26rem,92vw)] -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-xl border bg-card p-6 shadow-xl">
          <Dialog.Title className="break-all font-semibold">Add member to {project}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            New users must sign in to the portal once before you add them.
          </Dialog.Description>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready) save(username.trim(), role)
            }}
          >
            <label className="block text-sm font-medium">
              Portal username
              <Input
                className="mt-2"
                disabled={pending}
                autoComplete="off"
                maxLength={admin ? 100 : 255}
                placeholder={admin ? "Search users" : "Exact username"}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                  setSelected(false)
                  setPage(1)
                }}
              />
            </label>
            {search && (
              <div className="max-h-44 overflow-auto rounded-md border text-sm">
                <QueryFeedback query={accounts} />
                {accounts.data?.users.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={!!u.roles[project]}
                    className="block w-full break-all p-2 text-left hover:bg-muted disabled:text-muted-foreground"
                    onClick={() => {
                      setUsername(u.username)
                      setSelected(true)
                    }}
                  >
                    {u.username}
                    {u.roles[project] && " · Already a member"}
                  </button>
                ))}
                {accounts.data && !accounts.data.users.length && <p className="p-2">No matching users.</p>}
                {accounts.data && (page > 1 || accounts.data.more) && (
                  <div className="flex items-center gap-2 p-2">
                    <Pagination page={page} more={accounts.data.more} go={setPage} compact />
                  </div>
                )}
              </div>
            )}
            <div className="flex items-center justify-between text-sm">
              Role
              <RoleSelect
                label="New member role"
                role={role}
                admin={admin}
                disabled={pending}
                onChange={setRole}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="outline" disabled={pending}>
                  Cancel
                </Button>
              </Dialog.Close>
              <Button disabled={!ready}>{pending ? "Adding…" : "Add member"}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
