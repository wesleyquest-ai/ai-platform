# Portal frontend

Requires Node.js 20.19+ (Node.js 22 is used in the Dockerfile). Follow the [portal README](../README.md) to run the backend and start Vite.

The shell is adapted from the official [shadcn/ui dashboard-01](https://ui.shadcn.com/blocks/dashboard). Its sidebar, cards, and chart are built with the shadcn/ui components checked into this directory. See [upstream license](SHADCN-LICENSE.md).

The sidebar shows Overview, Projects, and Infrastructure. Set `showInSidebar` for active top-level pages in `src/config/navigation.ts` and register the page in `src/app/router.tsx`. Project-specific pages belong under `projects/:projectId`, which currently opens the development environment. Components query FastAPI through same-origin routes under `/api/v1`.
