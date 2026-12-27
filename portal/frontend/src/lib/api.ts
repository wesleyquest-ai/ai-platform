import { queryOptions, type QueryKey } from "@tanstack/react-query"

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

export function apiQuery<T>(path: string, queryKey: QueryKey = [path]) {
  return queryOptions({
    queryKey,
    queryFn: async ({ signal }): Promise<T> => {
      return readApi<T>(path, signal)
    },
  })
}

type FailureMessage = string | ((status: number) => string)

async function requestApi(path: string, init: RequestInit, fallback?: FailureMessage) {
  let response: Response
  try {
    response = await fetch("/api/v1" + path, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    const message = init.method === "POST"
      ? "The portal API is unreachable. Check the current state before retrying."
      : "The portal API is unreachable. Try again."
    throw new ApiError(0, message, { cause: error })
  }
  if (response.ok) return response

  const body: unknown = await response.json().catch(() => null)
  const detail = body && typeof body === "object" && "detail" in body ? body.detail : null
  const status = response.status
  if (typeof detail === "string") throw new ApiError(status, detail)
  if (status === 422 && Array.isArray(detail)) {
    const issues = detail.map(issue => {
      const field = Array.isArray(issue?.loc) ? issue.loc.slice(1).join(".") : ""
      return [field, issue?.msg].filter(Boolean).join(" · ")
    }).filter(Boolean)
    if (issues.length) throw new ApiError(status, issues.join(" / "))
  }
  const message = typeof fallback === "function" ? fallback(status) : fallback
  throw new ApiError(status, message ?? `The portal API returned HTTP ${status}.`)
}

export async function readApi<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await requestApi(path, { signal })
  return response.json()
}

export async function downloadCsv(path:string) {
  const response=await requestApi(path,{})
  if(!response.headers.get("content-type")?.startsWith("text/csv"))throw new Error("CSV export unavailable.")
  const url=URL.createObjectURL(await response.blob())
  const link=document.createElement("a")
  link.href=url
  link.download="audit.csv"
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export function postApi(path: string, body: unknown, fallback: FailureMessage) {
  return requestApi(path, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, fallback)
}

export type DemoList<T> = { demo: true; items: T[] }

export function isTemporaryFailure(error: unknown) {
  return error instanceof ApiError &&
    (error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500)
}
