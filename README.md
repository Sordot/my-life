# My Life — Personal Dashboard

A lightweight, local-first personal dashboard with an at-a-glance **Activity Feed** and four starter modules styled in a **Frutiger Eco / Techno-Zen** light & dark theme.

## Modules

- **Activity Feed** — Automatically surfaces actionable highlights across modules (significant stock moves, bills due today/soon, overdue or due tasks, waiting grocery runs). Built with a pluggable provider pattern (`server/feed.ts`) so future integrations like Google Calendar or Gmail can plug straight in.
- **Stocks & Watchlist** — Track holdings and watched tickers with live Yahoo Finance quotes (cached server-side with offline fallback), daily change, `% return`, sparklines, and quick links to E*TRADE.
- **Subscriptions & Utilities** — Track fixed subscriptions alongside flexible utilities/services modeled as averages or min–max ranges, with live monthly & annual budget calculations.
- **To-Do List** — Simple running task list with optional due dates and smart relative reminders.
- **Grocery Lists** — Multi-store lists (`Trader Joe's`, `Costco`, etc.) with quick add, check-off, and store tabs.

## Running Locally

```powershell
# Development (API on :3001 + Vite frontend on :5173)
npm run dev

# Or production build + single-port server on http://localhost:3001
npm run build
npm start
```

Data is persisted locally in `data/db.json` (git-ignored).
