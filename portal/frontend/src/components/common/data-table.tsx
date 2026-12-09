import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, useReactTable, type ColumnDef,
} from "@tanstack/react-table"
import { Search } from "lucide-react"
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { EmptyState } from "./feedback"

export function DataTable<T extends { id: string; status: string }>({ data, columns, noun }: {
  data: T[]; columns: ColumnDef<T>[]; noun: string
}) {
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const statuses = Array.from(new Set(data.map(row => row.status))).sort()
  const columnFilters = useMemo(() => status ? [{ id: "status", value: status }] : [], [status])
  const table = useReactTable({
    data, columns, getRowId: row => row.id,
    state: { globalFilter: search, columnFilters },
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  })
  const rows = table.getRowModel().rows
  const count = table.getFilteredRowModel().rows.length
  const { pageIndex, pageSize } = table.getState().pagination

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap gap-3 border-b p-4">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={event => { table.setPageIndex(0); setSearch(event.target.value) }}
            className="pl-9" placeholder={`Search ${noun}`} aria-label={`Search ${noun}`} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span>Status</span>
          <select className="focus-ring h-9 rounded-md border bg-card px-2" value={status}
            onChange={event => { table.setPageIndex(0); setStatus(event.target.value) }}>
            <option value="">All statuses</option>
            {statuses.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <Table>
        <caption className="sr-only">{noun}</caption>
        <TableHeader>
          {table.getHeaderGroups().map(group => <TableRow key={group.id}>
            {group.headers.map(header => <TableHead key={header.id} scope="col" className="px-4">
              {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
            </TableHead>)}
          </TableRow>)}
        </TableHeader>
        <TableBody>
          {rows.map(row => <TableRow key={row.id}>
            {row.getVisibleCells().map(cell => <TableCell key={cell.id} className="px-4 py-3">
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </TableCell>)}
          </TableRow>)}
          {rows.length === 0 && <TableRow><TableCell colSpan={columns.length}>
            <EmptyState message={`No ${noun} match these filters.`} />
          </TableCell></TableRow>}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm text-muted-foreground">
        <span aria-live="polite">{count ? `${pageIndex * pageSize + 1}–${pageIndex * pageSize + rows.length} of ${count}` : "0 results"}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>Previous</Button>
          <Button variant="outline" size="sm" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>Next</Button>
        </div>
      </div>
    </div>
  )
}
