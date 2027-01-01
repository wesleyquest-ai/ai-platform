import { apiQuery } from "@/lib/api"
type Profile = { host: string; path: string; realm: string; repository: string; verified: string }
export type Rule = { dev: string; prod: string; path: string }
export type Config = {
  revision: number
  profiles: Record<string, Profile>
  default: string
  projects: Record<string, Rule>
}
export const base = "/admin/registries"
export const catalog = apiQuery<Config>(base)
