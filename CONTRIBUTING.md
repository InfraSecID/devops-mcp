# Contributing

Thanks for considering a contribution to **devops-mcp**!

## Development setup

```bash
# Node.js >= 20 (22 LTS recommended)
node -v
npm ci

# Run everything CI runs:
npm run verify
```

`npm run verify` is the single source of truth and expands to:

| Step            | Command                        |
| --------------- | ------------------------------ |
| Lint            | `npm run lint`                 |
| Typecheck       | `npm run typecheck`            |
| Unit tests      | `npm run test:unit`            |
| Integration     | `npm run test:integration`     |
| Build           | `npm run build`                |
| Workflow YAML   | `npm run lint:yaml`            |
| Self test       | `npm run selftest`             |

## Project layout

```
src/
  config/env.ts        zod-validated environment configuration
  lib/                 result envelope, redaction, exec, http, guards, rate limit
  tools/devops/        kubernetes, docker, CI pipeline, deployment tools
  tools/devsecops/     secrets, deps, container, IaC, SBOM, policy, reporting
  tools/bughunter/     static scan, SAST, deps, HTTP fuzz, repro, triage
  resources/           repo://, config://, scan:// resources
  prompts/             prompt templates
  selftest.ts          offline checks used by CI
  index.ts             entry point (stdio / http / --selftest)
tests/
  unit/                vitest unit tests (mocked exec + msw HTTP)
  integration/         real MCP client over stdio against dist/
  fixtures/            fake repo + executable shims for external binaries
```

## Adding a tool

1. Create the tool with `defineTool()` in the appropriate
   `src/tools/<domain>/` file:

   ```ts
   export const myTool = defineTool({
     name: 'devops.example.thing',
     description: 'One clear sentence. What it does and when to use it.',
     inputSchema: z.object({ /* every field validated */ }),
     write: false,              // true → dry-run / confirm / ALLOW_WRITE
     handler: async (args) => ok({ /* data */ }),
   });
   ```

2. Register it in the domain index (`devopsTools`, `devsecopsTools`,
   `bughunterTools`) — `src/tools/index.ts` asserts the registry is unique
   and self-test checks the expected tool count.
3. Return the shared envelope (`ok()` / `throw new AppError(...)`); never
   return raw strings or throw plain errors from a handler.
4. Add unit tests (mock `src/lib/exec.js` and/or use `msw` for HTTP) **and**
   a valid/invalid input case in `tests/integration/server.test.ts`.
5. Update `EXPECTED_TOOL_COUNT` if you changed the number of tools.

## Coding standards

- **TypeScript ESM** with `NodeNext` resolution — imports use explicit
  `.js` extensions.
- **No `any`** in new code; `eslint` (`typescript-eslint` type-checked
  rules) and `prettier --check` must pass.
- **No `eval` / `new Function` / shell string interpolation** — ever.
- All user input passes through a zod schema before touching a handler.
- Errors are `AppError`s with a stable `code` from the shared error-code
  union, plus an actionable `hint`.
- Logs must go through `logger` (it redacts secrets automatically).

## Commit messages

Conventional Commits are required (`feat:`, `fix:`, `docs:`, `test:`,
`ci:`, `chore:`) — the release workflow builds the changelog from them.

## Pull requests

1. Fork and create a branch from `main`.
2. Make sure `npm run verify` is green locally.
3. Keep PRs focused; include tests for bug fixes.
4. Fill in the PR template describing *why* the change is needed.
5. CI must pass (quality, security, docker, self-test-mcp).

## Reporting bugs

Use the bug report template and include:

- `node -v`, `npm -v`, OS
- the tool name and arguments (redact any secrets!)
- the exact envelope returned (`{ ok, data?, error?, meta }`)

Security issues → see [SECURITY.md](SECURITY.md). **Do not** open a public
issue for vulnerabilities.
