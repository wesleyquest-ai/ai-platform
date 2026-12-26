import {
  flexRender, getSortedRowModel, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, useReactTable, type ColumnDef,
} from "@tanstack/react-table"
import { ChevronLeft, ChevronRight, ListFilter } from "lucide-react"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { useMemo } from "react"
import { Button } from "@/components/ui/button"
import { ClearFilters, SearchField } from "./filters"
import { useSearchParams } from "react-router"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { EmptyState } from "./feedback"

export function DataTable<T extends { id: string; status: string }>({ data, columns, noun, preview = false, secondaryColumns, extraStatuses = [] }: {
  data: T[]; columns: ColumnDef<T>[]; noun: string; preview?: boolean; secondaryColumns?: string[]; extraStatuses?: string[]
}) {
  const [,setParams] = useSearchParams()
  const [term, setSearch] = useUrlFilter("q")
  const [filter, setStatus] = useUrlFilter("status")
  const search = preview ? "" : term
  const status = preview ? "" : filter
  const statuses = Array.from(new Set([...data.map(row => row.status), ...extraStatuses, ...(status ? [status] : [])])).sort()
  const columnFilters = useMemo(() => status ? [{ id: "status", value: status }] : [], [status])
  const table = useReactTable({
    data, columns, getRowId: row => row.id,
    state: { globalFilter: search, columnFilters },
    getSortedRowModel: getSortedRowModel(), getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  })
  const rows = table.getRowModel().rows
  const count = table.getFilteredRowModel().rows.length
  const { pageIndex, pageSize } = table.getState().pagination

  return (
    <div className={cn("@container/table min-w-0 overflow-hidden bg-card", !preview && "rounded-xl border")}>
      {!preview && <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-card p-3.5 sm:px-5">
        <SearchField label={`Search ${noun}`} value={search} onChange={v=>{ table.setPageIndex(0); setSearch(v) }}/>
        <Select value={status || "*"} onValueChange={value => { table.setPageIndex(0); setStatus(value === "*" ? "" : value) }}>
          <SelectTrigger aria-label="Status" className="min-w-36 gap-2 bg-card shadow-none">
            <ListFilter className="size-4 text-muted-foreground" aria-hidden="true" /><SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="*">All statuses</SelectItem>
            {statuses.map(value => <SelectItem value={value} key={value}>{value === "attention" ? "All requiring attention" : value}</SelectItem>)}
          </SelectContent>
        </Select>
        {(status || search) && <ClearFilters clear={()=>{table.setPageIndex(0);setParams(prev=>{
          const next=new URLSearchParams(prev)
          next.delete("q")
          next.delete("status")
          return next
        })}}/>}
      </div>}
      <Table className={secondaryColumns && "table-fixed @lg/table:table-auto"}>
        <caption className="sr-only">{noun}</caption>
        <TableHeader className="bg-background">
          {table.getHeaderGroups().map(group => <TableRow key={group.id}>
            {group.headers.map(header => <TableHead key={header.id} scope="col" aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : undefined} className={cn(
              "h-9 px-3 text-xs font-semibold text-muted-foreground @lg/table:px-3 @7xl/table:px-5",
              secondaryColumns?.includes(header.column.id) && "hidden @lg/table:table-cell",
              secondaryColumns && header.column.id === "status" && "w-36 @lg/table:w-auto",
              header.column.id === "actions" && "w-16",
            )}>
              {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
            </TableHead>)}
          </TableRow>)}
        </TableHeader>
        <TableBody>
          {rows.map(row => <TableRow key={row.id}>
            {row.getVisibleCells().map(cell => <TableCell key={cell.id} className={cn(
              "px-3 py-3 @lg/table:px-3 @7xl/table:px-5",
              secondaryColumns?.includes(cell.column.id) && "hidden @lg/table:table-cell",
            )}>
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </TableCell>)}
          </TableRow>)}
          {rows.length === 0 && <TableRow><TableCell colSpan={columns.length}>
            <EmptyState message={preview ? `No ${noun} available.` : `No ${noun} match these filters.`} />
          </TableCell></TableRow>}
        </TableBody>
      </Table>
      {!preview && <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm sm:px-5 text-muted-foreground">
        <span aria-live="polite">{count ? `${pageIndex * pageSize + 1}–${pageIndex * pageSize + rows.length} of ${count}` : "0 results"}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" className="size-8" aria-label="Previous page" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}><ChevronLeft /></Button>
          <Button variant="outline" size="icon" className="size-8" aria-label="Next page" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}><ChevronRight /></Button>
        </div>
      </div>}
    </div>
  )
}
