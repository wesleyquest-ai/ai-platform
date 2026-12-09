# Portal frontend

Requires Node.js 20.19+ (Node.js 22 is used in the Dockerfile). Follow the [portal README](../README.md) to run the backend and start Vite.

The shell is adapted from the official [shadcn/ui dashboard-01](https://ui.shadcn.com/blocks/dashboard). Its sidebar, cards, and chart are built with the shadcn/ui components checked into this directory. See [upstream license](SHADCN-LICENSE.md).

Add new top-level navigation in `src/config/navigation.ts` and register its page in `src/app/router.tsx`. Project-specific pages belong under the `projects/:projectId` route. Components query FastAPI through same-origin routes under `/api/v1`.
