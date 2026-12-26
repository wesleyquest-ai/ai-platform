import {
  flexRender, getSortedRowModel, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, useReactTable, type ColumnDef,
} from "@tanstack/react-table"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3 } from "lucide-react"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Choice, choices, ClearFilters, SearchField } from "./filters"
import { useSearchParams } from "react-router"
import { DropdownMenu, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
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
    data, columns, autoResetPageIndex: false, enableMultiSort: false, getRowId: row => row.id,
    state: { globalFilter: search, columnFilters },
    getSortedRowModel: getSortedRowModel(), getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  })
  const rows = table.getRowModel().rows
  const count = table.getFilteredRowModel().rows.length
  const { pageIndex, pageSize } = table.getState().pagination

  const pageCount = table.getPageCount()
  useEffect(() => {
    if (pageIndex >= pageCount && pageIndex > 0) table.setPageIndex(Math.max(0, pageCount - 1))
  }, [pageCount, pageIndex, table])
  const optional = table.getAllLeafColumns().filter(col => secondaryColumns?.includes(col.id))

  return (
    <div className={cn("@container/table min-w-0 overflow-hidden bg-card", !preview && "rounded-xl border")}>
      {!preview && <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-card p-3.5 sm:px-5">
        <SearchField label={`Search ${noun}`} value={search} onChange={v=>{ table.setPageIndex(0); setSearch(v) }}/>
        <Choice label="Status" value={status} className="min-w-36"
          options={[["", "All statuses"], ...statuses.map(value => [value, value === "attention" ? "Needs attention" : value] as const)]}
          onChange={value => { table.setPageIndex(0); setStatus(value) }} />
        {optional.length > 0 && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="hidden @lg/table:inline-flex"><Columns3 />Columns</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {optional.map(col => <DropdownMenuCheckboxItem key={col.id} checked={col.getIsVisible()}
              onSelect={event => event.preventDefault()} onCheckedChange={visible => {
                if (!visible && col.getIsSorted()) col.clearSorting()
                col.toggleVisibility(visible)
              }}>
              {String(col.columnDef.header)}
            </DropdownMenuCheckboxItem>)}
          </DropdownMenuContent>
        </DropdownMenu>}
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
            {group.headers.map(header => {
              const content = header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())
              const sorted = header.column.getIsSorted()
              const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown
              return <TableHead key={header.id} scope="col" aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined} className={cn(
                  "h-9 px-3 text-xs font-semibold text-muted-foreground @lg/table:px-3 @7xl/table:px-5",
                  secondaryColumns?.includes(header.column.id) && "hidden @lg/table:table-cell",
                  secondaryColumns && header.column.id === "status" && "w-36 @lg/table:w-auto",
                  header.column.id === "actions" && "w-16",
                )}>
                  {!preview && header.column.getCanSort() ?
                    <button type="button" className={cn("inline-flex min-h-8 items-center gap-1 rounded hover:text-primary focus-visible:-outline-offset-1", sorted && "text-primary")}
                      onClick={() => { table.setPageIndex(0); header.column.toggleSorting() }}>
                      {content}<Icon aria-hidden className="size-3.5" />
                    </button> : content}
                </TableHead>
            })}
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
        <div className="flex items-center gap-2">
          <span>Rows</span>
          <Choice label="Rows per page" value={String(pageSize)} options={choices(["10", "25", "50"])}
            className="h-8" onChange={size => table.setPageSize(Number(size))} />
          <Button variant="outline" size="icon" className="size-8" aria-label="Previous page" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}><ChevronLeft /></Button>
          <Button variant="outline" size="icon" className="size-8" aria-label="Next page" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}><ChevronRight /></Button>
        </div>
      </div>}
    </div>
  )
}
