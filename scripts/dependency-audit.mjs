#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const severityRank = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
let failed = false;

// Reviewed advisories that may ship for a limited time. Each entry names one
// advisory in one package, says why it is tolerable, and stops working on its
// expiry date so the decision is made again rather than forgotten. Prefer an
// upgrade or a compatible override; never add an entry without a review.
const acceptedAdvisories = [
  {
    directory: 'backend', package: 'zod', advisory: 'GHSA-mrhx-c7xc-m3w5',
    reviewed: '2026-12-04', expires: '2027-02-01',
    reason: 'Only fixed in zod 4.6.6, a major migration of every request schema. The flaw collects one issue per '
      + 'invalid array element; request bodies are capped at 100 kB uncompressed and rate limited, so one request '
      + 'costs a bounded burst of memory instead of exhausting the process.',
  },
];
const today = new Date().toISOString().slice(0, 10);

/** The live exceptions covering every high/critical advisory of a package, or null when any is uncovered. */
function acceptedExceptions(directory, vulnerability) {
  const severe = (vulnerability.via || []).filter(via =>
    typeof via === 'string' || severityRank[via.severity] >= severityRank.high);
  const matches = severe.map(via => typeof via === 'string' ? undefined : acceptedAdvisories.find(entry =>
    entry.directory === directory && entry.package === vulnerability.name
    && via.url?.endsWith(`/${entry.advisory}`) && today < entry.expires));
  return matches.length && matches.every(Boolean) ? matches : null;
}

for (const requested of process.argv.slice(2)) {
  const directory = resolve(requested);
  const lock = JSON.parse(readFileSync(resolve(directory, 'package-lock.json'), 'utf8'));
  const result = spawnSync('npm', ['audit', '--omit=dev', '--json'], {
    cwd: directory, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  let audit;
  try { audit = JSON.parse(result.stdout); }
  catch {
    console.error(`Dependency audit failed for ${requested}: npm did not return JSON.\n${result.stderr.trim()}`);
    failed = true;
    continue;
  }
  if (audit.error) {
    console.error(`Dependency audit failed for ${requested}: ${audit.error.summary || audit.error.message || 'registry error'}`);
    failed = true;
    continue;
  }

  const blocking = [];
  const developmentOnly = [];
  let acceptedCount = 0;
  for (const vulnerability of Object.values(audit.vulnerabilities || {})) {
    if (severityRank[vulnerability.severity] < severityRank.high) continue;
    const vulnerableProductionNodes = (vulnerability.nodes || []).filter(node => {
      const entry = lock.packages?.[node];
      // npm marks packages reachable only through development or optional
      // development tools as dev or devOptional in lockfile v3.
      return !entry || (entry.dev !== true && entry.devOptional !== true);
    });
    const record = `${vulnerability.name} (${vulnerability.severity})`;
    if (!vulnerableProductionNodes.length) { developmentOnly.push(record); continue; }
    const accepted = acceptedExceptions(requested, vulnerability);
    if (accepted) {
      for (const entry of accepted) {
        console.warn(`${requested}: accepted until ${entry.expires} (reviewed ${entry.reviewed}): ${record} ${entry.advisory}. ${entry.reason}`);
      }
      acceptedCount += accepted.length;
    } else blocking.push(`${record}: ${vulnerableProductionNodes.join(', ')}`);
  }
  if (developmentOnly.length) {
    console.warn(`${requested}: non-blocking development/build advisories: ${developmentOnly.join(', ')}`);
  }
  if (blocking.length) {
    console.error(`${requested}: high/critical production dependency advisories:\n${blocking.map(item => `- ${item}`).join('\n')}`);
    failed = true;
  } else {
    console.log(`${requested}: no ${acceptedCount ? 'unreviewed ' : ''}high/critical advisories in the installed production dependency graph.`);
  }
}

if (process.argv.length < 3) {
  console.error('Usage: node scripts/dependency-audit.mjs <package-directory> [...]');
  process.exit(2);
}
if (failed) process.exit(1);
