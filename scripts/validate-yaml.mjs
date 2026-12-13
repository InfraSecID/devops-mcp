#!/usr/bin/env node
/**
 * Validate GitHub configuration YAML:
 *  - every file parses (syntax) and is a mapping
 *  - workflow files (.github/workflows/*) require `on` + `jobs`, every job
 *    declares `runs-on` and at least one step, every step has `uses`/`run`
 *  - .github/dependabot.yml requires a non-empty `updates` list
 *
 * Exits non-zero when any file is invalid.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = [];

function collect(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) collect(full);
    else if (/\.(yml|yaml)$/.test(entry)) targets.push(full);
  }
}

collect(path.join(root, '.github'));

const errors = [];
const checked = [];

for (const file of targets) {
  const rel = path.relative(root, file);
  let doc;
  try {
    doc = parse(readFileSync(file, 'utf8'));
  } catch (err) {
    errors.push(`${rel}: YAML syntax error — ${err.message}`);
    continue;
  }

  if (!doc || typeof doc !== 'object') {
    errors.push(`${rel}: document must be a mapping`);
    continue;
  }

  const isWorkflow = path.basename(path.dirname(file)) === 'workflows';
  if (!isWorkflow) {
    // Non-workflow GitHub config (e.g. dependabot.yml) — structural checks only.
    if (rel.endsWith('dependabot.yml')) {
      if (!Array.isArray(doc.updates) || doc.updates.length === 0) {
        errors.push(`${rel}: dependabot config needs a non-empty "updates" list`);
        continue;
      }
      doc.updates.forEach((update, index) => {
        if (!update || typeof update !== 'object' || !update['package-ecosystem']) {
          errors.push(`${rel}: updates[${index}] is missing "package-ecosystem"`);
        }
        if (!update.schedule || !update.schedule.interval) {
          errors.push(`${rel}: updates[${index}] is missing "schedule.interval"`);
        }
      });
    }
    checked.push(rel);
    continue;
  }

  // `on` may be parsed as the boolean key `true` by some YAML loaders.
  const hasTrigger = 'on' in doc || true in doc;
  if (!hasTrigger) {
    errors.push(`${rel}: missing "on" trigger`);
  }
  if (!doc.jobs || typeof doc.jobs !== 'object') {
    errors.push(`${rel}: missing "jobs" mapping`);
    continue;
  }

  for (const [name, job] of Object.entries(doc.jobs)) {
    if (!job || typeof job !== 'object') {
      errors.push(`${rel}: job "${name}" is not a mapping`);
      continue;
    }
    if (!job['runs-on'] && !job.uses) errors.push(`${rel}: job "${name}" is missing runs-on`);
    if (!Array.isArray(job.steps) || job.steps.length === 0) {
      if (!job.uses) errors.push(`${rel}: job "${name}" has no steps`);
    }
    if (Array.isArray(job.steps)) {
      job.steps.forEach((step, index) => {
        if (!step || typeof step !== 'object') {
          errors.push(`${rel}: job "${name}" step #${index} is not a mapping`);
          return;
        }
        if (!step.uses && !step.run) {
          errors.push(`${rel}: job "${name}" step #${index} needs "uses" or "run"`);
        }
      });
    }
  }

  checked.push(rel);
}

if (checked.length === 0) {
  errors.push('no workflow files found under .github/');
}

if (errors.length > 0) {
  process.stderr.write(`${errors.map((e) => `✗ ${e}`).join('\n')}\n`);
  process.exit(1);
}

process.stdout.write(`✓ validated ${checked.length} workflow file(s): ${checked.join(', ')}\n`);
