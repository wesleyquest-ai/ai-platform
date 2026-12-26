import { useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { sessionQuery } from "./api"
import { Layers3 } from "lucide-react"
import { useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

export function SignIn() {
  const client = useQueryClient()
  useEffect(() => {
    client.removeQueries({ predicate: query => query.queryKey[0] !== sessionQuery.queryKey[0] })
  }, [client])
  const [params] = useSearchParams()
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <Card className="w-full max-w-sm shadow-none">
        <CardHeader>
          <span className="mb-2 grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Layers3 className="size-5" aria-hidden="true" />
          </span>
          <CardTitle>AI Platform</CardTitle>
          <CardDescription>Sign in to access your projects and platform resources.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {params.get("auth") === "failed" && <p role="alert" className="text-sm text-destructive">
            Sign-in could not be completed. Please try again.
          </p>}
          <Button asChild className="w-full"><a href="/api/v1/auth/login">Sign in</a></Button>
        </CardContent>
      </Card>
    </main>
  )
}
