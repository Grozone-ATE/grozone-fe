import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

function parseArgs(argv) {
  let checkOnly = false;
  let reportFile = null;
  let policyFile = null;
  let failOn = "all";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check-only") {
      checkOnly = true;
    } else if (arg === "--report-file") {
      reportFile = argv[i + 1] ?? null;
      i += 1;
    } else if (arg === "--policy-file") {
      policyFile = argv[i + 1] ?? null;
      i += 1;
    } else if (arg === "--fail-on") {
      failOn = argv[i + 1] ?? "all";
      i += 1;
    }
  }
  if (failOn !== "all" && failOn !== "runtime") {
    throw new Error(`Invalid --fail-on value "${failOn}" (expected all|runtime)`);
  }
  return { checkOnly, reportFile, policyFile, failOn };
}

function runCommand(cmd, args) {
  return spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    shell: process.platform === "win32",
  });
}

function runNpm(args) {
  return runCommand("npm", args);
}

export function loadAuditPolicy(policyPath) {
  if (!policyPath) {
    return [];
  }
  const absPath = resolve(policyPath);
  const parsed = JSON.parse(readFileSync(absPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) {
    throw new Error(`Invalid audit policy version in ${absPath}`);
  }
  if (!Array.isArray(parsed.ignore)) {
    throw new Error(`Audit policy "ignore" must be an array in ${absPath}`);
  }
  return parsed.ignore.map((entry, idx) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`Audit policy entry #${idx} must be an object`);
    }
    for (const field of ["id", "package", "reason", "owner", "expires_on"]) {
      if (typeof entry[field] !== "string" || !entry[field].trim()) {
        throw new Error(
          `Audit policy entry #${idx} missing non-empty string "${field}"`,
        );
      }
    }
    if (
      entry.scope !== undefined &&
      entry.scope !== "runtime" &&
      entry.scope !== "dev"
    ) {
      throw new Error(
        `Audit policy entry #${idx} invalid scope "${entry.scope}" (expected runtime|dev)`,
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.expires_on.trim())) {
      throw new Error(
        `Audit policy entry #${idx} invalid ISO date "${entry.expires_on}"`,
      );
    }
    const checkDate = new Date(`${entry.expires_on.trim()}T00:00:00Z`);
    if (Number.isNaN(checkDate.getTime())) {
      throw new Error(
        `Audit policy entry #${idx} invalid ISO date "${entry.expires_on}"`,
      );
    }
    return {
      id: entry.id.trim(),
      package: entry.package.trim().toLowerCase(),
      reason: entry.reason.trim(),
      owner: entry.owner.trim(),
      expiresOn: entry.expires_on.trim(),
      scope: entry.scope ?? null,
    };
  });
}

function extractAdvisoryIds(entry) {
  const ids = new Set();
  for (const via of entry?.via ?? []) {
    if (via && typeof via === "object") {
      if (via.source !== undefined && via.source !== null) {
        ids.add(String(via.source));
      }
      if (typeof via.url === "string") {
        const ghsa = via.url.match(/GHSA-[a-z0-9-]+/i);
        if (ghsa) {
          ids.add(ghsa[0].toUpperCase());
        }
      }
    }
  }
  return Array.from(ids);
}

export function applyAuditPolicy(
  summary,
  policy,
  { runtimePackages = null, today = new Date().toISOString().slice(0, 10) } = {},
) {
  const items = summary.items ?? [];
  if (!policy || policy.length === 0) {
    return {
      active: items.map((item) => ({
        ...item,
        isRuntime: runtimePackages ? runtimePackages.has(item.name) : true,
      })),
      ignored: [],
      expiredErrors: [],
    };
  }

  const active = [];
  const ignored = [];
  const expiredErrors = [];

  for (const item of items) {
    const pkgNorm = item.name.toLowerCase();
    const isRuntime = runtimePackages ? runtimePackages.has(item.name) : true;
    const scopeName = isRuntime ? "runtime" : "dev";
    const advisoryIds = item.advisoryIds ?? [];
    const matchingRules = policy.filter(
      (rule) =>
        rule.package === pkgNorm &&
        (rule.scope === null || rule.scope === scopeName) &&
        (advisoryIds.includes(rule.id) ||
          advisoryIds.includes(rule.id.toUpperCase()) ||
          rule.id === "*"),
    );

    if (matchingRules.length === 0) {
      active.push({ ...item, isRuntime });
      continue;
    }

    const validRules = matchingRules.filter((rule) => rule.expiresOn >= today);
    if (validRules.length > 0) {
      ignored.push({ ...item, isRuntime });
    } else {
      const newest = matchingRules
        .map((r) => r.expiresOn)
        .sort()
        .at(-1);
      expiredErrors.push(
        `${item.name} (${item.severity}) policy exception expired on ${newest}`,
      );
      active.push({ ...item, isRuntime });
    }
  }

  return { active, ignored, expiredErrors };
}

export function summarizeAudit(auditJson) {
  const counts = auditJson?.metadata?.vulnerabilities ?? {};
  const vulnerabilities = Object.values(auditJson?.vulnerabilities ?? {});
  const total =
    counts.total ??
    (counts.info ?? 0) +
      (counts.low ?? 0) +
      (counts.moderate ?? 0) +
      (counts.high ?? 0) +
      (counts.critical ?? 0);

  const items = vulnerabilities.map((entry) => ({
    name: entry.name,
    severity: entry.severity ?? "unknown",
    isDirect: Boolean(entry.isDirect),
    fixAvailable: entry.fixAvailable ?? false,
    range: entry.range ?? "",
    advisoryIds: extractAdvisoryIds(entry),
  }));

  const safeFixable = items.filter(
    (item) =>
      item.fixAvailable === true ||
      (typeof item.fixAvailable === "object" &&
        item.fixAvailable !== null &&
        item.fixAvailable.isSemVerMajor === false),
  );

  return { total, counts, items, safeFixable };
}

export function buildReportMarkdown(
  before,
  after,
  checkOnly,
  { ignored = [], expiredErrors = [] } = {},
) {
  const lines = [
    "## npm Security Dependency Sync",
    "",
    `- Mode: \`${checkOnly ? "check-only" : "sync"}\``,
    `- Before: **${before.total}** vulnerabilities`,
    `- After: **${after.total}** vulnerabilities`,
  ];
  if (after.items.length > 0) {
    lines.push("", "### Remaining Vulnerabilities", "");
    for (const item of after.items) {
      const fixDesc =
        typeof item.fixAvailable === "object" && item.fixAvailable !== null
          ? `fix: ${item.fixAvailable.name}@${item.fixAvailable.version} (major=${Boolean(item.fixAvailable.isSemVerMajor)})`
          : `fixAvailable=${Boolean(item.fixAvailable)}`;
      const scopeTag = item.isRuntime === false ? "dev" : "runtime";
      lines.push(
        `- \`${item.name}\` (${item.severity}, ${scopeTag}, ${item.range || "*"}) — ${fixDesc}`,
      );
    }
  } else {
    lines.push("", "All lockfile dependencies are clean (0 vulnerabilities).");
  }
  if (ignored.length > 0) {
    lines.push("", "### Policy-Allowlisted Vulnerabilities", "");
    for (const item of ignored) {
      lines.push(`- \`${item.name}\` (${item.severity}, ${item.range || "*"})`);
    }
  }
  if (expiredErrors.length > 0) {
    lines.push("", "### Expired Policy Exceptions", "");
    for (const msg of expiredErrors) {
      lines.push(`- ${msg}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function runAuditJson(extraArgs = []) {
  const res = runNpm(["audit", "--json", ...extraArgs]);
  if (res.error) {
    throw res.error;
  }
  const stdout = (res.stdout || "").trim();
  if (!stdout) {
    throw new Error(
      `npm audit returned empty stdout (stderr: ${res.stderr || ""})`,
    );
  }
  return JSON.parse(stdout);
}

function writeGithubOutputs(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v}\n`);
  appendFileSync(outputPath, lines.join(""), "utf8");
}

function hasLockfileGitDiff() {
  const diff = runCommand("git", [
    "diff",
    "--quiet",
    "--",
    "package.json",
    "package-lock.json",
  ]);
  return diff.status !== 0;
}

function main() {
  const { checkOnly, reportFile, policyFile, failOn } = parseArgs(
    process.argv.slice(2),
  );
  const policy = loadAuditPolicy(policyFile);
  const before = summarizeAudit(runAuditJson());

  let after = before;
  let changed = false;
  if (!checkOnly && before.total > 0) {
    const fixRes = runNpm(["audit", "fix"]);
    if (fixRes.error) {
      throw fixRes.error;
    }
    after = summarizeAudit(runAuditJson());
    changed = hasLockfileGitDiff();
  }

  let runtimePackages = null;
  if (after.total > 0) {
    const prodAudit = summarizeAudit(runAuditJson(["--omit=dev"]));
    runtimePackages = new Set(prodAudit.items.map((item) => item.name));
  }

  const { active, ignored, expiredErrors } = applyAuditPolicy(after, policy, {
    runtimePackages,
  });

  const activeSummary = {
    total: active.length,
    counts: after.counts,
    items: active,
    safeFixable: active.filter((item) =>
      after.safeFixable.some((sf) => sf.name === item.name),
    ),
  };

  const unresolvedBlocking =
    expiredErrors.length > 0 ||
    active.some((item) => failOn === "all" || item.isRuntime !== false);

  if (reportFile) {
    const absPath = resolve(reportFile);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(
      absPath,
      buildReportMarkdown(before, activeSummary, checkOnly, {
        ignored,
        expiredErrors,
      }),
      "utf8",
    );
  }

  writeGithubOutputs({
    changed: changed ? "true" : "false",
    before_total: String(before.total),
    after_total: String(active.length),
    unresolved_blocking: unresolvedBlocking ? "true" : "false",
  });

  for (const msg of expiredErrors) {
    console.error(`EXPIRED POLICY: ${msg}`);
  }

  if (active.length > 0) {
    console.error(
      `Found ${active.length} un-allowlisted vulnerabilities in package-lock.json.`,
    );
    for (const item of active) {
      const scopeTag = item.isRuntime === false ? "dev" : "runtime";
      console.error(`  - ${item.name} (${item.severity}, ${scopeTag})`);
    }
  } else if (expiredErrors.length === 0) {
    console.log("All lockfiles clean (0 vulnerabilities).");
  }

  if (checkOnly) {
    if (unresolvedBlocking) {
      process.exitCode = 1;
    }
    return;
  }

  if (!changed && unresolvedBlocking) {
    process.exitCode = 1;
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
if (isMain) {
  main();
}
