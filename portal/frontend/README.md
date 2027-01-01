# Portal frontend

Requires Node.js 20.19+ (Node.js 22 is used in the Dockerfile). Follow the [portal README](../README.md) to run the backend and start Vite.

The shell is adapted from the official [shadcn/ui dashboard-01](https://ui.shadcn.com/blocks/dashboard). Its sidebar, cards, and chart are built with the shadcn/ui components checked into this directory. See [upstream license](SHADCN-LICENSE.md).

The sidebar shows Overview, Projects and Deployments. Developers and project owners also see Workspaces. Platform administrators can open Infrastructure and Activity. Overview, Projects and Activity share the operation panel in `src/components/operations`. Activity uses an inline panel from 1100px up and a sheet on narrower screens. Overview and project pages keep the sheet. The `operation` query parameter links to a specific operation. Commands are for copying only. Set `showInSidebar` for active top-level pages in `src/config/navigation.ts` and register the page in `src/app/router.tsx`. Project-specific pages belong under `projects/:projectId`, which opens the project overview. The project switcher preserves the current environment. Workspaces lists the current user's environments across projects. Components query FastAPI through same-origin routes under `/api/v1`.

### Resource charts

Shared components in `src/components/charts` render allocation and usage separately. Overview reads cluster history, while Project Overview and Development share a project-specific query. History refreshes every minute for 1h and every five minutes for longer windows while visible. A gap means a missing sample. CPU and memory use blue and violet, with exact values available in tooltips.

### Browser regression tests

Run from `portal/frontend` with Node.js 22. The tests start Vite preview on loopback port 4276, serve the production build and intercept portal API requests. They do not need a cluster or credentials.

```sh
npm ci
npm run check
npx playwright install --with-deps --only-shell chromium
npm run test:e2e
```

The shared `npm run check` command runs lint, unit tests, unused code and duplication checks, and the production build with type checking. The service CI tests use Bash with local stand-ins for Git, GitHub CLI and Docker.

The browser installation step needs network access and permission to install system dependencies. On a prepared machine, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a compatible Chromium executable and skip installation. Rebuild after changing source files. Playwright keeps failure traces in `test-results/`. Both portal image pipelines run the browser tests before publishing the frontend.

### Refresh and recovery

Use `useDashboardQuery` for data refreshed by the page controls and `QueryFeedback` alongside the last available result. Keep session checks, operation timelines, log streaming and form validation independent. Use a shared query key prefix to invalidate related lists and details after mutations. The API helpers preserve HTTP status and validation errors. Writes never retry automatically.

The HTML entry point must revalidate on navigation. Hashed assets can remain cached. If a lazy import fails after deployment, the current tab tries one reload per minute. The fallback page provides a manual retry if the problem persists.
