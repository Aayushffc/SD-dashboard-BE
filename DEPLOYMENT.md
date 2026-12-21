# Render Deployment Guide (SD-dashboard-BE)

This repository includes a [`render.yaml`](./render.yaml) Blueprint for deploying the NestJS backend on **Render**.

## Option 1: Deploy via Render Blueprint (`render.yaml`)

1. Push `SD-dashboard-BE` to GitHub/GitLab.
2. In the Render Dashboard, go to **New → Blueprint** and select this repository.
3. Render automatically reads `render.yaml`:
   - **Runtime:** Node (`NODE_VERSION=22.14.0`)
   - **Region:** `singapore` (matches Neon `ap-southeast-1`)
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `npm run start:render` (runs `npx prisma migrate deploy && node dist/main.js`)
   - **Health Check Path:** `/api/health`
4. Fill in the prompted `sync: false` environment variables.

## Option 2: Manual Web Service Setup on Render

- **Build Command:** `npm ci && npm run build`
- **Start Command:** `npm run start:render`
- **Health Check Path:** `/api/health`

## Required Environment Variables

| Variable | Example / Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Neon PostgreSQL connection string (`.../sdd?sslmode=require`) |
| `JWT_SECRET` | Random string, **at least 32 characters** (`generateValue: true` in Blueprint) |
| `JWT_EXPIRES_IN` | `7d` |
| `INTERNAL_API_SECRET` | Random string (>= 16 chars) — **must match** `INTERNAL_API_SECRET` in Vercel FE |
| `FRONTEND_URL` | `https://sd-dashboard-neon.vercel.app` |
| `CORS_ORIGIN` | `https://sd-dashboard-neon.vercel.app` |

## API Docs

- Interactive API Docs: `https://sd-dashboard-be.onrender.com/docs` (or `/api/docs`)

## GitHub OAuth & Optional Integrations

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_OAUTH_REDIRECT_URI`: `https://sd-dashboard-be.onrender.com/api/github/oauth/callback`
  - Also add this exact callback URL in your GitHub OAuth App settings.
- Optional: `GITHUB_TOKEN`, `AZURE_DEVOPS_PAT`, `OPENAI_API_KEY`, `AWS_BEDROCK_MODEL_ID`

## Initial Database Seed (First Deploy Only)

If deploying to an empty database, run once locally against `DATABASE_URL` or via Render Shell:

```bash
npm run db:seed
```
