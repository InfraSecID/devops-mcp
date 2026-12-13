# Security Policy

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report them privately:

- GitHub Security Advisories: *Security → Report a vulnerability* on this
  repository, or
- Email: `security@example.com` (replace with the maintainer address)

Include as much of the following as you can:

- description of the issue and its impact
- reproduction steps or a proof of concept
- affected version / commit

You should receive an acknowledgement within **3 business days** and a
fix or mitigation timeline within **10 business days**. We will coordinate
disclosure with you.

## Supported versions

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |

## Security model of this server

`devops-mcp` executes external commands and can trigger outbound HTTP. The
following controls are enforced in code (not just by convention):

### 1. Write operations are dry-run by default

- Every mutating tool (`devops.k8s.apply`, `devops.deploy.trigger`, …)
  returns a **plan** with `meta.dryRun: true` unless:
  - `ALLOW_WRITE=true` in the environment, **and**
  - `"confirm": true` in the tool arguments, **and**
  - for deployments, a valid `DEPLOY_APPROVAL_TOKEN` is presented.
- `devops.deploy.trigger` never calls a webhook that is not explicitly
  configured via `DEPLOY_WEBHOOK_URL`.

### 2. Outbound fuzzing is allowlist-only

- `bughunter.fuzz.http` refuses any host that is not in
  `TARGET_ALLOWLIST` **before** opening a socket, returning
  `{ ok: false, error: { code: "FORBIDDEN" } }`.
- Redirects are not followed across allowlist boundaries, and every
  request honours `HTTP_TIMEOUT_MS` (default 30 s).

### 3. Path traversal protection

- `repo://{path}` resources resolve through `resolveSafePath()`, which:
  - rejects NUL bytes,
  - rejects absolute paths,
  - rejects any `..` segment that escapes `REPO_ROOT`.
- File contents are passed through the secret redactor before being
  returned to the client.

### 4. Command execution hardening

- Arguments are passed as an **array** to `child_process.spawn` (no shell
  interpolation), with an explicit `shell: false`.
- Every command has a hard timeout (`EXEC_TIMEOUT_MS`, default 30 s) and a
  bounded output buffer.
- External binaries are resolved from `PATH`; a missing binary produces a
  structured `BINARY_NOT_FOUND` error with an install hint — the server
  never falls back to `eval`/`new Function`.

### 5. No code evaluation

- There is no `eval`, `new Function`, dynamic `import()` of user input, or
  template-driven shell construction anywhere in `src/`.

### 6. Secrets never leave the process

- All logging goes through `redact()`, which masks AWS keys, tokens,
  private keys, bearer headers and URL credentials, keeping only the last
  4 characters for correlation.
- `config://env` exposes only the keys in `ENV_WHITELIST`;
  `GITHUB_TOKEN`, `GITLAB_TOKEN`, `DEPLOY_APPROVAL_TOKEN` and
  `DEPLOY_WEBHOOK_URL` are **never** exposed or logged.

### 7. Input validation & rate limiting

- Every tool input is validated with zod **twice**: by the MCP SDK schema
  and by `executeTool`, producing a structured `VALIDATION_ERROR` rather
  than a crash.
- A per-tool token bucket (`RATE_LIMIT_PER_MINUTE`, default 10/min)
  prevents runaway loops; throttled calls return `RATE_LIMITED`.

### 8. Least privilege in containers

- The published image runs as a non-root `app` user, with `cap_drop: ALL`,
  `no-new-privileges`, a read-only root filesystem (compose) and `tini` as
  PID 1.

## Threat model assumptions

- The MCP host (client) is trusted to start the process; anyone with
  access to the MCP session can invoke read-only tools within `REPO_ROOT`.
- The operator is responsible for choosing a tight `TARGET_ALLOWLIST` and
  for keeping `ALLOW_WRITE=false` unless a change is intended.
- External scanners (`trivy`, `semgrep`, …) are trusted binaries installed
  by the operator; their output is parsed defensively but not sandboxed.
