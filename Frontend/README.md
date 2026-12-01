# NexaAI frontend

React 19 single-page app built with Vite. It talks to the Express API in `../Backend`.

Requires Node.js 22.13+ (22.x) or 24.x.

```bash
npm ci
npm run dev      # http://localhost:5173
npm run lint
npm run build    # output in dist/
npm run preview  # serve the production build locally
```

## Configuration

Copy `.env.example` to `.env` only if you need to override the API URL.

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:5000` in dev, same origin in production builds | Base URL of the API, no trailing slash. Embedded at build time, so rebuild after changing it. |

See the [root README](../README.md) for backend setup and deployment.
