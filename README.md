# NexaAI

A full-stack AI chat application: a React + Vite frontend and an Express backend that streams answers from Google Gemini models, with optional MongoDB storage for accounts and conversations.

NexaAI is an independent project. It is not affiliated with OpenAI or Google.

## Features

- **Streaming chat** over server-sent events, with Markdown, tables (GFM) and code blocks.
- **Accounts** with email and password (bcrypt hashes, 30-day JWT sessions), plus a guest mode. Guest conversations are not saved to an account.
- **Attachments**: images are sent to the model; text is extracted from PDF (`pdf-parse`) and text or code files. The API can also extract DOCX text (`mammoth`).
- **Model fallback**: if one Gemini model fails, the backend tries the next model in its list.
- **Runs without a database**: if MongoDB is not configured or unreachable, data is kept in memory.

### Limitations

- Sign in with email and password, or chat as a guest. Social sign-in is not available.
- **In-memory mode loses all data** (accounts and conversations) when the backend restarts, redeploys or spins down. Configure MongoDB for anything you want to keep.
- Responses depend on the availability and quotas of your Gemini API key. Model output can be wrong.

## Tech stack

- **Frontend**: React 19, Vite 8, Framer Motion, Lucide icons, `react-markdown` + `remark-gfm`, plain CSS
- **Backend**: Node.js (ES modules), Express 5, Mongoose 9, `openai` SDK against Gemini's OpenAI-compatible endpoint, `@google/genai`, `bcryptjs`, `jsonwebtoken`

## Getting started

### Prerequisites

- **Node.js 22.13+ (22.x) or 24.x.** Installed dependencies require it: `openai` needs Node 22+, `pdf-parse` 22.3+, Vite 22.12+ and ESLint 22.13+.
- A [Gemini API key](https://aistudio.google.com/)
- Optional: a MongoDB database, such as a [MongoDB Atlas](https://www.mongodb.com/atlas) cluster

### Install and run

From the repository root:

```bash
npm run setup                          # npm ci in Backend and Frontend
cp Backend/.env.example Backend/.env   # then fill in the values
```

Start each part in its own terminal:

```bash
npm run dev:backend    # http://localhost:5000
npm run dev:frontend   # http://localhost:5173
```

### Root scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | Clean install of both apps from their lockfiles |
| `npm run build` | `setup`, then builds the frontend into `Frontend/dist` |
| `npm start` | Starts the backend, which also serves `Frontend/dist` if it exists |
| `npm test` | Runs the backend tests |
| `npm run lint` | Lints the frontend |

`npm start` and `npm test` need `npm run setup` or `npm run build` to have run first. Stop running dev servers before `setup` or `build`, because `npm ci` replaces `node_modules`.

## Environment variables

### Backend (`Backend/.env`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Gemini API key |
| `JWT_SECRET` | In production | Signs login sessions. Use a long random value. If unset in development, a temporary secret is generated and sessions end on restart. In production the server refuses to start without it. |
| `MONGODB_URI` | No | MongoDB connection string. Without it (and without the fallback), data is in memory only. |
| `MONGODB_FALLBACK_URI` | No | Second connection string (for example a non-SRV `mongodb://` one), used when `MONGODB_URI` is unset or an SRV connection to it fails |
| `MONGODB_DB_NAME` | No | Database name (default `nexaai`) |
| `CORS_ORIGIN` | Recommended in production | Comma-separated browser origins allowed to call the API. Empty allows all origins. |
| `TRUST_PROXY_HOPS` | No | Number of reverse proxies in front of the server (default 1 in production, 0 otherwise) |
| `NODE_ENV` | No | Set to `production` when deployed |
| `PORT` | No | HTTP port (default `5000`; Render provides it) |

Generate a secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### Frontend

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | Only if the API is on another origin | API base URL without a trailing slash. Defaults to `http://localhost:5000` in development and the same origin in production builds. It is embedded at build time and public. |

Never commit `.env` files or put secrets in `VITE_` variables.

## Tests

```bash
npm test        # backend
npm run lint    # frontend
```

GitHub Actions (`.github/workflows/ci.yml`) runs frontend lint and build, and the backend tests, on pull requests and pushes to `main`. It uses no secrets.

## Deployment (Render)

[`render.yaml`](render.yaml) defines a free Node web service (`nexaai-backend`) and a static site (`nexaai-frontend`).

1. In the Render Dashboard, create a Blueprint from this repository and enter the prompted values: `GEMINI_API_KEY`, `MONGODB_URI` and `CORS_ORIGIN`. `JWT_SECRET` is generated. `CORS_ORIGIN` is the frontend's public origin, such as `https://<frontend>.onrender.com`; if the assigned URL is different from what you entered, correct it on the backend's Environment page.
2. Check that the frontend's `VITE_API_URL` is the backend's full `https://` URL. If it is empty or wrong, set it by hand and redeploy the frontend.
3. Open `<backend URL>/api/health` to confirm the API is up.

If you use a custom domain, update `CORS_ORIGIN` to match. On an existing Blueprint, Render does not prompt for newly added `sync: false` variables, so add them on the service's Environment page.

Free web services spin down after 15 minutes without traffic, and the next request takes about a minute. Without MongoDB, spinning down also erases all data.

**Single-service alternative:** run `npm run build` and `npm start` from the repository root. The backend then serves the built frontend from the same origin, so `VITE_API_URL` is not needed.

## Project structure

```
Backend/
  config/      environment, secrets and database setup
  models/      Mongoose schemas (User, Thread)
  routes/      REST endpoints (auth, chats)
  services/    Gemini calls and document text extraction
  utils/       auth middleware and helpers
  server.js    Express entry point
Frontend/
  public/      static assets
  src/         React components, API client and styles
  index.html   HTML entry point
render.yaml    Render Blueprint
```

## License

MIT License. Created by [yashcod21er](https://github.com/yashcod21er).
