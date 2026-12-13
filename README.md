# devops-mcp

**Production-grade Model Context Protocol server that merges three domains —
DevOps, DevSecOps and BugHunter — into 22 tools, 4 resources and 3 prompts.**

TypeScript · ESM · Node ≥ 20 · `@modelcontextprotocol/sdk` · zod · vitest ·
GitHub Actions · Docker

```bash
npm ci && npm run build && node dist/index.js --selftest
# { "ok": true, "checks": [ ... ] }
```

---

## Table of contents

- [Quick start](#quick-start)
- [Tools](#tools) (22)
- [Resources](#resources) (4)
- [Prompts](#prompts) (3)
- [Safety model](#safety-model)
- [Configuration](#configuration)
- [Transports](#transports)
- [CLI & self-test](#cli--self-test)
- [Docker](#docker)
- [CI/CD](#cicd)
- [Development](#development)
- [Assumptions](#assumptions)
- [License](#license)

---

## Quick start

```bash
git clone <repo> && cd devops-mcp
npm ci
npm run build

# offline verification (what CI runs)
node dist/index.js --selftest

# serve over stdio — register in your MCP host:
#   { "command": "node", "args": ["dist/index.js"] }
node dist/index.js
```

### Registering with an MCP host

**Claude Desktop / `claude_desktop_config.json`:**

```json
{
  "mcpServers": {
    "devops-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/devops-mcp/dist/index.js"],
      "env": {
        "REPO_ROOT": "/absolute/path/to/your/repo",
        "TARGET_ALLOWLIST": "127.0.0.1,localhost",
        "ALLOW_WRITE": "false"
      }
    }
  }
}
```

**`opencode.json` / other hosts:** the same `command` + `args` shape.

**HTTP transport:**

```bash
node dist/index.js --http --port 3000
# POST http://127.0.0.1:3000/mcp   (Streamable HTTP, JSON response mode)
```

---

## Tools

Every tool returns the same JSON envelope as text content:

```json
{
  "ok": true,
  "data": { },
  "meta": { "tool": "devops.k8s.get_pods", "durationMs": 12, "ts": "…" }
}
```

On failure: `{ "ok": false, "error": { "code": "BINARY_NOT_FOUND", "message": "…", "hint": "…" }, "meta": { … } }`.

### DevOps (9)

| Tool | Description |
| ---- | ----------- |
| `devops.k8s.get_pods` | List pods in a namespace with optional label selector |
| `devops.k8s.describe` | Describe a pod / deployment / service |
| `devops.k8s.logs` | Fetch pod logs (`tail`, `since`, `lines`) |
| `devops.k8s.apply` | **Write** — apply a manifest (dry-run by default) |
| `devops.k8s.rollout_status` | Rollout status of a deployment |
| `devops.docker.ps` | List Docker containers |
| `devops.docker.logs` | Fetch container logs (`tail`, `since`) |
| `devops.ci.pipeline_status` | Latest GitHub Actions / GitLab CI runs |
| `devops.deploy.trigger` | **Write** — trigger a deployment (dry-run by default) |

### DevSecOps (7)

| Tool | Description |
| ---- | ----------- |
| `devsecops.scan.secrets` | Scan a folder for leaked secrets (regex + entropy) |
| `devsecops.scan.dependencies` | Audit deps for CVEs (`npm audit` / `pip-audit` / `trivy fs`) |
| `devsecops.scan.container` | Scan an image with Trivy |
| `devsecops.scan.iac` | Terraform/K8s misconfigurations (checkov / tfsec) |
| `devsecops.sbom.generate` | CycloneDX SBOM (package.json or image via syft) |
| `devsecops.policy.check` | OPA/conftest policy evaluation |
| `devsecops.report.summary` | Aggregate scans → risk score + action queue |

### BugHunter (6)

| Tool | Description |
| ---- | ----------- |
| `bughunter.static.scan` | Semgrep scan (security / OWASP / secrets rulesets) |
| `bughunter.sast.report` | Parse Semgrep JSON → structured findings (CWE, severity) |
| `bughunter.deps.outdated` | Outdated + vulnerable dependencies |
| `bughunter.fuzz.http` | **Allowlist-only** HTTP fuzzing |
| `bughunter.repro.generate` | Repro steps + minimal `curl` PoC (never executed) |
| `bughunter.triage` | TP / FP / needs-review classification with confidence |

---

## Resources

| URI | Contents |
| --- | -------- |
| `repo://{path}` | File inside `REPO_ROOT`, **secrets redacted**, traversal blocked |
| `config://env` | Whitelisted non-secret configuration |
| `scan://latest/{tool}` | Most recent result of a scanning tool |
| `scan://latest` | All stored scan records |

```bash
# via any MCP client
read_resource("repo://src/config.js")     # → redacted file contents
read_resource("config://env")             # → { derived: {...}, note: "…" }
```

## Prompts

| Prompt | Purpose |
| ------ | ------- |
| `devops.triage_incident` | Root-cause analysis from pod logs + status |
| `devsecops.review_pr` | Security-focused PR review (secrets, deps, IaC, code) |
| `bughunter.triage_findings` | Risk-based prioritisation of scan findings |

---

## Safety model

| Control | Behaviour |
| ------- | --------- |
| **Dry-run by default** | Write tools return a plan with `meta.dryRun: true`. Real execution needs `ALLOW_WRITE=true` **and** `"confirm": true` in the arguments (deployments also need `DEPLOY_APPROVAL_TOKEN`). |
| **Fuzz allowlist** | `bughunter.fuzz.http` rejects any host not in `TARGET_ALLOWLIST` *before* opening a socket → `FORBIDDEN`. |
| **Path traversal** | `repo://` paths are resolved with `resolveSafePath()`: NUL bytes, absolute paths and `..` escapes are rejected. |
| **No shell injection** | Commands run via `spawn` with an argument array and `shell: false`. |
| **No code evaluation** | No `eval`, no `new Function`, no dynamic import of user input. |
| **Structured errors** | Missing binaries → `BINARY_NOT_FOUND` + install hint (tests keep passing without the real tools installed). |
| **Timeouts** | `EXEC_TIMEOUT_MS` and `HTTP_TIMEOUT_MS` (both default 30 s) cap every subprocess and request. |
| **Rate limit** | Per-tool token bucket, `RATE_LIMIT_PER_MINUTE` (default 10) → `RATE_LIMITED`. |
| **Secret redaction** | Logs and `repo://` output pass through `redact()`; only the last 4 characters of a secret are kept. |
| **Input validation** | zod schema on the MCP surface **and** inside `executeTool` → `VALIDATION_ERROR`, never a crash. |

See [SECURITY.md](SECURITY.md) for the full threat model.

---

## Configuration

All configuration is environment variables, validated with zod at startup.
Copy [`.env.example`](.env.example) for the annotated template.

| Variable | Default | Description |
| -------- | ------- | ----------- |
| `ALLOW_WRITE` | `false` | Kill-switch for mutating tools |
| `TARGET_ALLOWLIST` | *(empty)* | Comma-separated hosts fuzzing may contact |
| `RATE_LIMIT_PER_MINUTE` | `10` | Token bucket per tool |
| `EXEC_TIMEOUT_MS` | `30000` | Subprocess timeout |
| `HTTP_TIMEOUT_MS` | `30000` | Outbound HTTP timeout |
| `REPO_ROOT` | `cwd` | Root for `repo://` resources |
| `LOG_LEVEL` | `info` | `debug \| info \| warn \| error` |
| `CI_PROVIDER` | `github` | `github \| gitlab` |
| `GITHUB_TOKEN` / `GITLAB_TOKEN` | — | Optional API tokens (**never logged**) |
| `DEPLOY_APPROVAL_TOKEN` | — | Required for real deployments |
| `DEPLOY_WEBHOOK_URL` | — | POST target for real deployments |

---

## Transports

| Mode | Command |
| ---- | ------- |
| stdio (default) | `node dist/index.js` |
| HTTP | `node dist/index.js --http --port 3000` |
| Self test | `node dist/index.js --selftest` |
| Help / version | `node dist/index.js --help` · `--version` |

---

## CLI & self-test

`--selftest` runs **offline** checks and exits `0`/`1` — this is the gate used
by the `self-test-mcp` CI job and the Docker `HEALTHCHECK`:

```bash
node dist/index.js --selftest
```

Checks: config loads · registry integrity · tool count = 22 · schemas are zod
objects · invalid input → structured `VALIDATION_ERROR` · valid input →
envelope · token bucket throttles · secret redaction · path-traversal guard ·
target-allowlist guard · rate limiting · store round-trip.

---

## Docker

```bash
# build + run the offline self test
docker build -t devops-mcp:local .
docker run --rm devops-mcp:local --selftest

# scan a repository (read-only mount)
docker run --rm -v "$PWD":/workspace:ro -e REPO_ROOT=/workspace devops-mcp:local

# or via compose
SCAN_ROOT=$PWD docker compose up --build
```

The image is multi-stage, runs as a non-root user, drops all capabilities,
uses `tini` as PID 1 and exposes a `HEALTHCHECK` backed by `--selftest`.

---

## CI/CD

`.github/workflows/ci.yml` — 4 jobs on every push / PR to `main`:

| Job | What it does |
| --- | ------------ |
| **quality** | lint · workflow-YAML validation · typecheck · unit tests with coverage · integration tests (real MCP client over stdio) · build — on Node 20 **and** 22 |
| **security** | `npm audit --audit-level=high` · Semgrep (`p/security-audit`, `p/secrets`) · Trivy fs scan (HIGH/CRITICAL) · Gitleaks · SARIF upload |
| **docker** | Buildx build with GHA cache · `docker run … --selftest` smoke test · push to GHCR (main only) |
| **self-test-mcp** | `npm run build` → `node dist/index.js --selftest` → integration tests through a real MCP stdio client |

`.github/workflows/release.yml` — on `v*.*.*` tags: build & push versioned
GHCR images, generate a changelog with git-cliff, create the GitHub release.
`.github/dependabot.yml` — weekly npm + GitHub Actions updates.

Scanner scope is tuned so the *intentionally planted* fixture secrets stay
fixture-only noise: `.gitleaks.toml` allowlists `tests/**` (and one documented
fake self-test token), `.semgrepignore` skips `tests/`, `dist/` and
`node_modules/`, and the Trivy step passes
`skip-dirs: node_modules,tests,dist,coverage`. All four security gates
(`npm audit`, Semgrep, Trivy, Gitleaks) were executed against this tree and
come back clean.

---

## Development

```bash
npm run verify          # lint → typecheck → unit → integration → build → yaml → selftest
npm run test:unit       # vitest, mocked exec + msw
npm run test:integration# spawns dist/index.js, talks MCP over stdio
npm run test:coverage   # v8 coverage
npm run lint:fix        # eslint --fix
npm run format          # prettier --write
npm run lint:yaml       # validates .github/**/*.yml structure
```

Integration tests are **hermetic**: `tests/fixtures/bin/` contains executable
shims for `kubectl`, `docker`, `npm`, `trivy`, `semgrep`, `checkov`,
`conftest`, `pip-audit`, `tfsec` and `syft`, and `tests/fixtures/repo/` is a
tiny repository with planted secrets for scans. Nothing is downloaded and no
real cluster/registry is contacted.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full guide.

---

## Assumptions

Documented design decisions made while building this server:

1. **Node ≥ 20, developed on Node 22** — CI matrix covers both.
2. **`devops.docker.inspect` was dropped** to keep the registry at exactly
   22 tools; `docker.ps` and `docker.logs` cover the day-to-day needs and
   `docker inspect` output is a secret leak risk (env vars, labels).
3. **SDK-level vs. tool-level validation.** The MCP SDK validates against the
   JSON schema generated from the zod object, so *some* invalid inputs are
   rejected by the SDK as an `isError` text result while others reach the
   handler and come back as a structured `VALIDATION_ERROR` envelope. Both
   paths are non-crashing and are asserted in the integration tests.
4. **Fuzzing defaults to deny**: with an empty `TARGET_ALLOWLIST` every
   target is rejected. The integration test allowlists `127.0.0.1` only.
5. **External binaries are optional.** The server never bundles scanners;
   when one is missing it returns `BINARY_NOT_FOUND` with an install hint and
   unit tests mock `exec` entirely, so CI passes without `kubectl`/`trivy`/…
6. **Triage thresholds**: `true-positive` needs a score gap ≥ 25,
   `false-positive` ≥ 10 (test-fixture noise must classify as FP).
7. **`repo://` uses RFC 6570 reserved expansion (`{+path}`)** so multi-segment
   paths such as `repo://src/lib/util.ts` match the template.
8. **Secret redaction keeps the last 4 characters** of a matched secret so
   operators can correlate findings without exposing the value.
9. **Deployments POST JSON to `DEPLOY_WEBHOOK_URL`**; without it a real
   deployment returns `CONFIG_MISSING` instead of silently doing nothing.
10. **HTTP transport is optional** (`--http`); stdio remains the default and
    the only transport exercised by CI.

---

## License

MIT — see [LICENSE](LICENSE).
# devops-mcp
# devops-mcp
