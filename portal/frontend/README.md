# Portal frontend

Requires Node.js 20.19+ (Node.js 22 is used in the Dockerfile). Follow the [portal README](../README.md) to run the backend and start Vite.

The shell is adapted from the official [shadcn/ui dashboard-01](https://ui.shadcn.com/blocks/dashboard). Its sidebar, cards, and chart are built with the shadcn/ui components checked into this directory. See [upstream license](SHADCN-LICENSE.md).

The sidebar shows Overview, Projects, and Infrastructure. Platform administrators also see Activity at `/activity`. Overview, Projects and Activity share the operation panel in `src/components/operations`. Activity uses an inline panel from 1100px up and a sheet on narrower screens. Overview and project pages keep the sheet. The `operation` query parameter links to a specific operation. Commands are for copying only. Set `showInSidebar` for active top-level pages in `src/config/navigation.ts` and register the page in `src/app/router.tsx`. Project-specific pages belong under `projects/:projectId`, which opens the project overview. The project switcher preserves the current environment. Quick access links to Development. The standalone workspace list is demo-only. Components query FastAPI through same-origin routes under `/api/v1`.

### Resource charts

Shared components in `src/components/charts` render allocation and usage separately. Overview reads cluster history, while Project Overview and Development share a project-specific query. History refreshes every minute for 1h and every five minutes for longer windows while visible. A gap means a missing sample. CPU and memory use blue and violet, with exact values available in tooltips.
