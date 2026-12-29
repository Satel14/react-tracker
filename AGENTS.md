# Repository Guidelines

## Project Structure & Module Organization

This repository is split into two Node projects. `frontend/` contains the React 18 client built with Vite. The entry point is `frontend/src/index.jsx`; routes are declared in `src/router/routes.js` and rendered by `src/router/RouterLayout.jsx`. Application code lives in `frontend/src/`, with pages in `src/pages/`, shared UI in `src/component/`, API wrappers in `src/api/`, helpers in `src/helpers/`, translations in `src/Language/`, and SCSS in `src/style/`. Static assets are in `frontend/public/`.

`backend/` contains the Express API. Entry points are `backend/server.js` and `backend/routes.js`; handlers live in `backend/controllers/`, route definitions in `backend/routes/`, domain modules in `backend/modules/`, JSON data in `backend/json/`, and config in `backend/config/`.

## Build, Test, and Development Commands

Run commands from the relevant subdirectory:

- `cd frontend && npm start`: run the Vite dev server, proxying `/api` to `http://localhost:3003`.
- `cd frontend && npm run build`: create a production client build (Vite).
- `cd frontend && npm test`: run the Vitest suite once.
- `cd frontend && npm run test:watch`: run the Vitest suite in watch mode.
- `cd frontend && npm run lint`: run ESLint (`eslint .`).
- `cd backend && npm start`: start the Express server with `node server.js`.
- `cd backend && npx nodemon server.js`: start the API with reloads during local development.
- `cd backend && npm test`: run the backend test suite (`node --test`).
- `cd backend && npm run lint`: run ESLint (`eslint .`).

Run `npm install` in both projects before first use or after dependency changes. The backend declares Node 24 in `engines`, and the hosting service picks its Node version from that field.

Dependencies that look odd but are needed:

- `frontend/.npmrc` sets `legacy-peer-deps=true` because `react-switch-lang` still asks for React 16. The flag hides every other peer conflict too, so compare `npm ls --all` before and after adding a package.
- Nothing in `src/` imports `react-is`. It is there for `recharts` and has to stay on the same major as `react`.
- The `cookie` override is for `universal-cookie`, which `react-switch-lang` brings along.

## Coding Style & Naming Conventions

Use JavaScript and JSX consistently with nearby code. Prefer 2-space indentation, semicolons in frontend files, and CommonJS `require`/`module.exports` in backend files. Name React components and page files in `PascalCase` (`PlayerPage.jsx`) and helpers/modules in `camelCase` (`playerIdentity.js`).

Keep UI changes aligned with existing Ant Design, SCSS, and component patterns. Avoid broad folder renames such as `component` or `Language`.

## Testing Guidelines

Frontend tests use Vitest with React Testing Library. The suite is split into two Vitest projects declared under `test.projects` in `frontend/vite.config.js`: `logic` runs pure-logic specs (helpers, API wrappers, language files) in a Node environment with no DOM, and `dom` runs component specs in a jsdom environment via `frontend/src/setupTests.js`, which imports `@testing-library/jest-dom` and sets how long `findBy*` and `waitFor` wait. The `frontend/vite.*.test.js` files read the output of `npm run build` and are skipped when there is none. Add tests beside covered code using `*.test.js` or `*.test.jsx`. Focus on rendered behavior, routing, and API-state handling. The backend uses Node's built-in `node:test` runner (`npm test` = `node --test`) and has a real test suite; live PUBG API behavior still needs manual validation (e.g. `curl` against `http://localhost:3003/api/...`) since it requires a `PUBG_API_KEY`.

CI (`.github/workflows/ci.yml`) runs on every push and pull request with Node 24: `npm run lint` and `npm test` for the backend, `npm run lint`, `npm run build` and `npm test` for the frontend. The build comes before the tests because some of them read its output.

## Commit & Pull Request Guidelines

Recent history mostly uses Conventional Commit prefixes such as `feat:`, `fix:`, and `chore:`. Keep subjects short, imperative, and specific, for example `fix: normalize Steam avatar fallback`.

Pull requests should describe the change, list verification steps, link related issues when available, and include screenshots for visible frontend changes. Mention any required environment variables or deployment changes.

## Security & Configuration Tips

The backend loads `backend/.env` through `dotenv`; do not commit API keys, mail credentials, or service tokens. The server starts without any of these:

- `PUBG_API_KEY`: needed for everything that comes from PUBG: profiles, matches, leaderboards and the tier census.
- `DATABASE_URL`: Postgres for recent searches, ranked RP history and the tier census. Without it recent searches go to `backend/json/last-searcheds.json`, which is not in git, and the other two are off.
- `RESEND_API_KEY`: sends the bug-report form. Without it only that form answers 503. `EMAIL_USER` is the address the reports go to.
- `CORS_ORIGIN`: comma-separated origins that may call the API. Set it in production; unset means any origin.
- `CENSUS_TOKEN`: opens the two routes that start and watch a census run. `PUBG_CENSUS_SEASON` makes the census collect for one given season.
- `PUBG_SEASON_END_AT` or `PUBG_SEASON_END_DATE`: overrides the season countdown. The usual dates are in `backend/json/season-dates.json`.

The production port comes from `PORT` or `SERVER_PORT`, which must be real environment variables: the port is read before `.env` is loaded. Development always uses `3003`.

The frontend reads one variable at build time, `VITE_API_URL`, which replaces the default API address.
