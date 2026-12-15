import { queryOptions } from "@tanstack/react-query"

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export function apiQuery<T>(path: string) {
  return queryOptions({
    queryKey: [path],
    queryFn: async ({ signal }): Promise<T> => {
      return readApi<T>(path, signal)
    },
  })
}

export async function readApi<T>(path: string, signal: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, { signal })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error("The portal API is unreachable. Try again.", { cause: error })
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const detail = body && typeof body === "object" && "detail" in body ? body.detail : null
    throw new ApiError(
      response.status,
      typeof detail === "string" ? detail : `The portal API returned HTTP ${response.status}.`,
    )
  }
  return response.json() as Promise<T>
}

export type DemoList<T> = { demo: true; items: T[] }
