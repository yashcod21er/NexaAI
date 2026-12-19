# NexaAI

A full-stack AI chat application: a React + Vite frontend and an Express backend that streams answers from Google Gemini models, with optional MongoDB storage for accounts and conversations.

NexaAI is an independent project. It is not affiliated with OpenAI or Google.

## Features

- **Streaming chat** over server-sent events, with Markdown, tables (GFM) and code blocks.
- **Accounts** with email and password, plus a guest mode. Guest conversations are not saved to an account.
- **Account security**: see [Security](#security).
- **Reason and Code modes**, stopping a reply, writing a reply again, and a light and a dark theme.
- **Attachments**: images are sent to the model; text is extracted from PDF (`pdf-parse`) and text or code files. The API can also extract DOCX text (`mammoth`).
- **Model fallback**: if one Gemini model fails, the backend tries the next model in its list.
- **Waiting line**: when every model has reached its limit per minute, messages wait in order (up to 3 minutes) and the chat shows the place in line.
- **Runs without a database**: if MongoDB is not configured or unreachable, data is kept in memory.

### Limitations

- Sign in with email and password, or chat as a guest. Social sign-in is not available.
- **In-memory mode loses all data** (accounts and conversations) when the backend restarts, redeploys or spins down. Configure MongoDB for anything you want to keep.
- Responses depend on the availability and quotas of your Gemini API key. Model output can be wrong.

## Tech stack

- **Frontend**: React 19, Vite 8, Lucide icons, `react-markdown` + `remark-gfm`, plain CSS. The website at `/` is static HTML; the app is at `/chat`. Pages change with the browser's View Transitions, where it supports them.
- **Backend**: Node.js (ES modules), Express 5, Mongoose 9, `openai` SDK against Gemini's OpenAI-compatible endpoint, `@google/genai`, `bcryptjs`, `jsonwebtoken`, `helmet`, `express-rate-limit`

## Security

- Passwords need at least 8 characters and can't be a common one, a simple sequence, or the user's name or email. They are stored as bcrypt hashes.
- After 5 wrong passwords for one email within 15 minutes, more attempts are refused for a while. Attempts are also limited per IP address.
- In Settings, users can change their password, log out every other device, and delete their account with all its chats. Changing the password also logs out every other device.
- Sessions last 30 days and end at once when the account is deleted or logged out elsewhere.
- Responses carry security headers, including a Content Security Policy that allows only the site's own scripts. The server reads the built pages when it starts, so restart it after each frontend build.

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
| `CORS_ORIGIN` | Only if the frontend is on another origin | Comma-separated browser origins allowed to call the API. Empty allows all origins. |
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

[`render.yaml`](render.yaml) defines one free Node web service (`nexaai`). Express serves the API and the built frontend from the same address, so `VITE_API_URL` and `CORS_ORIGIN` are not needed.

1. In the Render Dashboard, create a Blueprint from this repository, choose the branch to deploy, and enter `GEMINI_API_KEY` and `MONGODB_URI`. `JWT_SECRET` is generated.
2. In MongoDB Atlas, allow the service's outbound IP addresses under Network Access.
3. Check the service log for `MongoDB Connected`. Without a database the app still runs, but data is lost on every restart.

Free services sleep when idle, so the first request after a pause is slow.

## Project structure

```
Backend/
  config/      environment, secrets and database setup
  models/      Mongoose schemas (User, Thread)
  routes/      REST endpoints (auth, chats)
  services/    Gemini calls and document text extraction
  utils/       auth middleware, password rules, security headers and helpers
  server.js    Express entry point
Frontend/
  public/      static assets, including the website's design kit in public/assets
  src/         React components, API client and styles
  index.html   the website (/)
  chat.html    the chat app (/chat)
render.yaml    Render Blueprint
```

## License

MIT License. Created by [yashcod21er](https://github.com/yashcod21er).
