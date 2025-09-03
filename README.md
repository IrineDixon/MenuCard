# Taylor's Pantry Chef

A React + Vite app for Taylor, a busy professional who wants quick help deciding what to cook based on ingredients on hand. Uses TheMealDB public API, requires no auth.

## Tech
- React + Vite
- Tailwind CSS
- Fetches from TheMealDB filter and lookup endpoints

## Features
- Search meals by ingredient (TheMealDB)
- Optional filters: avoid ingredients, time effort (quick/moderate/long heuristic)
- Recipe details with ingredients and steps
- Favorites saved in localStorage
- Responsive UI

## Prerequisites
- Node 18+ (recommended) and npm 8+

## Setup
```bash
npm install
```

## Run (dev)
```bash
npm run dev
```
Open the printed localhost URL.

## Build
```bash
npm run build
npm run preview
```

## Deploy on CodeSandbox
1. Create a new Vite React sandbox or import this repo from GitHub.
2. Ensure these files exist: `package.json`, `index.html`, `vite.config.js`, `src/`, `postcss.config.cjs`, `tailwind.config.cjs`.
3. It auto-installs and runs.

## Deploy on StackBlitz
1. Start a new Vite React project.
2. Replace its `src/` and configs with the files from this repo.
3. It auto-runs.

## Environment
- No secrets needed; public API only.

## Notes
- If Tailwind styles don’t apply, ensure PostCSS and Tailwind configs are CommonJS: `postcss.config.cjs` and `tailwind.config.cjs`.
- If fetch fails, check network connectivity or try a different ingredient.
