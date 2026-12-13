# fixture-app

Synthetic repository used by the devops-mcp integration tests.

- `package.json` feeds `devsecops.sbom.generate`
- `src/config.js` contains **fake** secrets for `devsecops.scan.secrets`
- `infra/s3.tf` is scanned by `devsecops.scan.iac`
