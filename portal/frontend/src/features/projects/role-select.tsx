import { Choice } from "@/components/common/filters"
export type Role = "viewer" | "developer" | "owner"
export function RoleSelect({
  role,
  label,
  admin,
  disabled,
  onChange,
}: {
  role: Role
  label: string
  admin: boolean
  disabled: boolean
  onChange: (role: Role) => void
}) {
  return (
    <Choice
      label={label}
      value={role}
      disabled={disabled}
      onChange={(v) => onChange(v as Role)}
      options={[
        ["viewer", "Viewer"],
        ["developer", "Developer"],
        ...(admin || role === "owner" ? [["owner", "Owner"] as const] : []),
      ]}
    />
  )
}
