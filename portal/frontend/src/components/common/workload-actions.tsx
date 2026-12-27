import { ChevronDown } from "lucide-react"
import { Link } from "react-router"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"

export function WorkloadActions({
  activity,
  children,
  disabled,
}: {
  activity: string
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          disabled={disabled}
          size="sm"
          variant="ghost"
          aria-label="More"
          className="mt-0.5 px-1.5 text-xs"
        >
          <span className="max-[380px]:sr-only">More</span>
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link to={activity}>Activity</Link>
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
