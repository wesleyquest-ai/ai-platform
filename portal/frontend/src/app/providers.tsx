import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { sessionQuery } from "@/features/auth/api"
import { ApiError } from "@/lib/api"

function handleUnauthorized(error: Error) {
  if (!(error instanceof ApiError) || error.status !== 401) return
  void queryClient.cancelQueries(sessionQuery)
  queryClient.setQueryData(sessionQuery.queryKey, { status: "signed_out", user: null })
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15_000 }, mutations: { retry: false } },
  queryCache: new QueryCache({ onError: handleUnauthorized }),
  mutationCache: new MutationCache({ onError: handleUnauthorized }),
})

export function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
