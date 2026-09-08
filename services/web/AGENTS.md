# Web development instructions

These rules apply to `services/web`.

## Architecture

- Use the Next.js App Router and TypeScript strict mode.
- Use Server Components by default. Add `"use client"` only for state, effects, event handlers, browser APIs, or client-only libraries.
- Keep route composition in `app`, domain behavior in `features`, reusable layout in `components/layout`, and shadcn primitives in `components/ui`.
- Do not put business logic in `components/ui`.
- Do not create Next.js Route Handlers as generic FastAPI proxies. Browser-to-FastAPI calls are the default. Route Handlers are reserved for health checks, session/authentication, or an explicitly justified BFF boundary.
- Split components that exceed roughly 300 lines or have more than one clear responsibility.

## Data and forms

- Server Components should fetch read-only data directly when client caching or interaction is unnecessary.
- Use TanStack Query for client caching, polling, mutations, optimistic updates, and interactive server state.
- Define query keys inside the owning feature.
- Every server-data view must handle loading, error, empty, and success states as applicable.
- Use React Hook Form with Zod schemas for non-trivial forms.
- Store shareable filters, searches, sorting, and pagination in URL search parameters.

## API contract

- `packages/contracts/openapi/openapi.yaml` is the API contract source of truth.
- Never manually edit files under `generated/api`.
- Regenerate API types with `npm run api:generate`.
- Application code must not call `fetch` directly. Use `features/*/api` through the shared typed client in `lib/api`.
- Server-only and browser API base URLs must remain distinct. Never expose server-only credentials through `NEXT_PUBLIC_*` variables.

## UI quality

- Prefer existing shadcn/ui primitives before adding a new generic primitive.
- Keep accessibility semantics, keyboard interaction, labels, and visible focus states intact.
- Do not use TypeScript `any` or suppress type errors to make a build pass.
- Add behavior tests with Vitest and Testing Library. Use Playwright for critical end-to-end user journeys when those journeys are introduced.

