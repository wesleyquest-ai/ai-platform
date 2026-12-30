import { ChevronDown, History } from "lucide-react"
import { Link } from "react-router"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from "@/components/ui/dropdown-menu"

export function WorkloadActions({ activity, children }: { activity: string; children?: ReactNode }) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="px-2 text-xs">
        <Link to={activity}>
          <History aria-hidden />
          <span className="max-sm:sr-only">Activity</span>
        </Link>
      </Button>
      {children && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" aria-label="More" className="mt-0.5 px-1.5 text-xs">
              <span className="max-[380px]:sr-only">More</span>
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{children}</DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}
