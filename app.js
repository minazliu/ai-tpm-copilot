const ISSUE_LIMIT = 8;
const GITHUB_API_PROXY_PATH = "/api/github";

const elements = {
  form: document.querySelector("#githubForm"),
  githubUrl: document.querySelector("#githubUrl"),
  githubStatus: document.querySelector("#githubStatus"),
  importGithub: document.querySelector("#importGithub"),
  triageSummary: document.querySelector("#triageSummary"),
  actionSheetBody: document.querySelector("#actionSheetBody"),
  tableWrap: document.querySelector("#tableWrap"),
  emptyState: document.querySelector("#emptyState"),
  exportCsv: document.querySelector("#exportCsv"),
  exportPanel: document.querySelector("#exportPanel"),
  csvPreview: document.querySelector("#csvPreview"),
  downloadCsv: document.querySelector("#downloadCsv"),
  copyCsv: document.querySelector("#copyCsv")
};

let currentActionSheet = [];
let currentCsvUrl = null;
let usedGithubToken = false;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatDate(value) {
  if (!value) return "No comment";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatTrackerDate(value) {
  if (!value) return "No comment";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "2-digit"
  });
}

function addDays(value, days) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + days);
  return date;
}

function daysBetween(start, end = new Date()) {
  const startDate = new Date(start);
  if (Number.isNaN(startDate.getTime())) return 0;
  return Math.max(0, Math.floor((end - startDate) / 86400000));
}

function formatRelativeAge(value) {
  if (!value) return "No comment";
  const days = daysBetween(value);
  if (days === 0) return "Today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

function labelText(issue) {
  return issue.labels.map((label) => label.name.toLowerCase()).join(" ");
}

function issueText(issue) {
  return `${issue.title} ${issue.body || ""} ${labelText(issue)}`.toLowerCase();
}

function priorityRank(priority) {
  return { P0: 0, P1: 1, P2: 2, P3: 3 }[priority] ?? 4;
}

function classifyTheme(issue) {
  const text = issueText(issue);
  if (/security|cve|vulnerability|auth|permission|token|secret/.test(text)) return "Security/Auth";
  if (/regression|crash|data loss|broken|cannot|fails|error/.test(text)) return "Reliability";
  if (/performance|slow|latency|timeout|memory|cpu/.test(text)) return "Performance";
  if (/install|upgrade|migration|release|version/.test(text)) return "Release";
  if (/accessibility|a11y|screen reader|keyboard/.test(text)) return "Accessibility";
  if (/docs|documentation|readme/.test(text)) return "Docs";
  return "Product";
}

function inferGoal(issue) {
  const theme = classifyTheme(issue);
  const text = issueText(issue);
  if (theme === "Security/Auth") return "Resolve security/auth issue";
  if (theme === "Reliability") return "Stabilize reliability issue";
  if (theme === "Performance") return "Improve performance path";
  if (theme === "Release") return "Unblock release/install flow";
  if (theme === "Accessibility") return "Fix accessibility gap";
  if (theme === "Docs") return "Update documentation";
  if (/feature|enhancement/.test(text)) return "Deliver product enhancement";
  return "Resolve product issue";
}

function inferPriority(issue) {
  const labels = issue.labels.map((label) => label.name.toLowerCase());
  const labelBlob = labels.join(" ");
  const text = issueText(issue);
  const age = daysBetween(issue.created_at);

  if (/\bp0\b|sev0|severity[:/-]\s*critical|priority[:/-]\s*critical|critical|blocker/.test(labelBlob) || /security|data loss|showstopper|release blocker|blocked|cannot start|cannot launch|cannot open/.test(text)) {
    return "P0";
  }

  if (/\bp1\b|sev1|severity[:/-]\s*high|priority[:/-]\s*high|high priority|important|regression/.test(labelBlob) || /crash|regression|auth|customer|enterprise|production|no workaround/.test(text) || issue.comments > 12) {
    return "P1";
  }

  if (/\bp2\b|sev2|medium|bug|candidate|verified|debt|feature|enhancement/.test(labelBlob) || /broken|fails|error|timeout|performance/.test(text) || age > 21 || issue.comments > 3) {
    return "P2";
  }

  return "P3";
}

function inferIssueStatus(issue, latestCommentDate, priority) {
  const text = issueText(issue);
  const staleDays = daysBetween(latestCommentDate || issue.updated_at || issue.created_at);
  const ageDays = daysBetween(issue.created_at);
  const noOwner = !issue.assignees?.length;
  const hasClosureSignal = /resolved|fixed|duplicate|closed by|workaround|verified|validated|confirmed fixed/.test(text);
  const hasActiveRisk = /needs more info|needs-confirmation|upstream|regression|crash|triage|investigate|blocked|failing|failure/.test(text);

  // R: severe impact, off track, and/or help needed.
  if (priority === "P0" || /blocked|security|data loss|showstopper|release blocker/.test(text) || (staleDays > 21 && !hasClosureSignal) || (noOwner && ageDays > 30)) {
    return { status: "R", color: "red" };
  }
  // Y: acceptable impact, under control, with line of sight back to green.
  if (priority === "P1" || hasActiveRisk || (staleDays > 7 && !hasClosureSignal) || issue.comments > 8 || (noOwner && ageDays > 7)) {
    return { status: "Y", color: "yellow" };
  }
  // G: on track, little to no impact, or resolved.
  return { status: "G", color: "green" };
}

function inferOwner(issue) {
  if (issue.assignees?.length) {
    return issue.assignees.map((assignee) => assignee.login).join(", ");
  }
  const labelOwner = issue.labels.find((label) => /area|team|owner|component/i.test(label.name));
  if (labelOwner) return labelOwner.name.replace(/^(area|team|owner|component)[:/-]\s*/i, "");
  return "Unassigned";
}

function summarizeIssue(issue) {
  const cleanBody = (issue.body || "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/[#>*_\-[\]()`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const bodySummary = cleanBody ? ` ${cleanBody.slice(0, 130)}${cleanBody.length > 130 ? "..." : ""}` : "";
  return `${issue.title}.${bodySummary}`;
}

function inferWorkloadSize(issue) {
  const labels = labelText(issue);
  const text = issueText(issue);
  const bodyLength = (issue.body || "").trim().length;
  let points = 1;

  if (/good first issue|easy|small|starter|papercut|typo|docs/.test(labels)) points -= 1;
  if (/refactor|architecture|api|migration|breaking|cross-platform|debt|proposal|feature/.test(text)) points += 2;
  if (/security|auth|permission|performance|memory|crash|data loss|regression/.test(text)) points += 1;
  if (bodyLength > 1200) points += 2;
  else if (bodyLength > 400) points += 1;
  if (issue.comments > 12) points += 2;
  else if (issue.comments > 4) points += 1;

  if (points <= 0) return { size: "S", label: "Small", targetDays: 2 };
  if (points <= 2) return { size: "M", label: "Medium", targetDays: 5 };
  if (points <= 4) return { size: "L", label: "Large", targetDays: 10 };
  return { size: "XL", label: "XL", targetDays: 15 };
}

function inferDueDate(issue, priority, status, workload) {
  let days = workload.targetDays;
  if (status === "R" || priority === "P0") days = Math.min(days, workload.size === "S" ? 1 : 5);
  else if (status === "Y" || priority === "P1") days = Math.min(days, workload.size === "S" ? 2 : 10);
  else if (workload.size === "L" || workload.size === "XL") days = 15;
  const dueDate = addDays(issue.created_at, days);
  return formatTrackerDate(dueDate);
}

function cleanSnippet(text, maxLength = 120) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/[#>*_[\]()`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sentenceWith(text, pattern) {
  const sentence = String(text || "")
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .find((item) => pattern.test(item.toLowerCase()));
  return cleanSnippet(sentence || "");
}

function issueSubject(issue) {
  return cleanSnippet(issue.title, 86);
}

function stablePick(issue, options) {
  const seed = Number(issue.number || issue.id || 0);
  return options[Math.abs(seed) % options.length];
}

function issueContext(issue, signals) {
  const combined = `${issue.title || ""} ${issue.body || ""} ${signals.commentText || ""}`;
  if (/copilot|chat|agent/i.test(combined)) return "Copilot/chat path";
  if (/terminal|shell|pty/i.test(combined)) return "Terminal path";
  if (/notebook|jupyter/i.test(combined)) return "Notebook path";
  if (/debug|breakpoint/i.test(combined)) return "Debug path";
  if (/extension|plugin/i.test(combined)) return "Extension path";
  if (/settings|configuration|preference/i.test(combined)) return "Settings path";
  if (/window|editor|tab|view/i.test(combined)) return "Editor path";
  if (/install|update|upgrade|release/i.test(combined)) return "Release path";
  return "Issue path";
}

function extractPullRequestsFromText(text) {
  const fullUrls = text.match(/https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/g) || [];
  const contextualRefs = [];
  const refPattern = /\b(?:pr|pull request|fixes|fixed by|closes|closed by|merged in|implemented in)\s+#(\d+)/gi;
  let match = refPattern.exec(text);
  while (match) {
    contextualRefs.push(`#${match[1]}`);
    match = refPattern.exec(text);
  }
  const matches = [...fullUrls, ...contextualRefs];
  return [...new Set(matches)].slice(0, 3);
}

function inferSignalFromDiscussion(issue, signals) {
  const combined = `${issue.body || ""} ${signals.commentText || ""}`.toLowerCase();
  if (/ci fail|checks fail|test fail|build fail/.test(combined)) return "ci-failing";
  if (/approved|lgtm|ready to merge|reviewed/.test(combined)) return "review-ready";
  if (/pull request|\/pull\/|merged|merge|fixes #|closes #|fixed by #|implemented in #/.test(combined) || signals.pullRequests.length) return "pr-linked";
  if (/repro|reproduce|steps to reproduce|minimal reproduction|sample repo/.test(combined)) return "repro-available";
  if (/cannot reproduce|can't reproduce|needs more info|need more info|missing information/.test(combined)) return "needs-info";
  if (/workaround|work around|temporary fix/.test(combined)) return "workaround";
  if (/bisect|root cause|introduced by|culprit|regression/.test(combined)) return "root-cause";
  if (/verified|validated|confirmed fixed|fixed in|resolved/.test(combined)) return "validated";
  return "needs-triage";
}

function inferStatusComment(issue, priority, status, workload, signals = {}) {
  const labels = labelText(issue);
  const text = issueText(issue);
  const discussionSignal = inferSignalFromDiscussion(issue, signals);
  const area = issueContext(issue, signals);
  const latestSignal = signals.lastCommentSnippet ? ` Latest comment: ${signals.lastCommentSnippet}.` : "";
  const prSummary = signals.pullRequests?.length ? ` Linked work: ${signals.pullRequests.join(", ")}.` : "";
  const scopeNote = workload.size === "S"
    ? "small"
    : workload.size === "M"
      ? "moderate"
      : "large";
  const statusTone = status === "R"
    ? "off track / help needed"
    : status === "Y"
      ? "in progress but not green"
      : "low risk or on track";

  if (discussionSignal === "ci-failing") {
    return stablePick(issue, [
      `${area}: validation is blocking progress. Ask the owner to post the failure summary, recovery ETA, and the exact signal that will turn this green.${latestSignal}${prSummary}`,
      `${area}: not ready to close because checks are still failing. Next update should show who owns the fix, when it will be rerun, and what passed.${latestSignal}${prSummary}`,
      `${area}: ${statusTone}; test/build signal needs a recovery plan. Keep this visible until the owner posts passing validation and release impact.${latestSignal}${prSummary}`
    ]);
  }
  if (discussionSignal === "review-ready") {
    return stablePick(issue, [
      `${area}: close to done. Drive the last review comments to closure, confirm acceptance, and record the build or release that includes the fix.${latestSignal}${prSummary}`,
      `${area}: waiting on final review or merge signal. Next update should say whether anything is blocking approval and when users get the fix.${latestSignal}${prSummary}`,
      `${area}: review looks active. Move this from yellow to green once approval, checks, and release vehicle are clear.${latestSignal}${prSummary}`
    ]);
  }
  if (discussionSignal === "pr-linked") {
    return stablePick(issue, [
      `${area}: fix path exists. Confirm whether the linked work is merged, what build carries it, and whether release notes or backport follow-up are needed.${latestSignal}${prSummary}`,
      `${area}: implementation is being tracked through linked work. Next move is to convert that into a ship date, validation owner, and user-facing update.${latestSignal}${prSummary}`,
      `${area}: likely no longer pure triage. Check the linked work for merge status, CI health, and whether affected users need mitigation before the release lands.${latestSignal}${prSummary}`
    ]);
  }
  if (discussionSignal === "validated") {
    return stablePick(issue, [
      `${area}: appears resolved. Capture the fixed version, ask for final reporter or maintainer confirmation, and close once confirmed.${latestSignal}${prSummary}`,
      `${area}: validation signal is positive. Next move is housekeeping: document where it was fixed and close with the confirmation link.${latestSignal}${prSummary}`,
      `${area}: likely green. Make sure the issue names the fixed build/version so future duplicate reports have a clear reference.${latestSignal}${prSummary}`
    ]);
  }
  if (/needs more info|needs-confirmation/.test(labels) || discussionSignal === "needs-info") {
    const missingContext = sentenceWith(`${issue.body || ""} ${signals.commentText || ""}`, /version|log|repro|environment|screenshot|missing|info/) || "repro details are incomplete";
    return stablePick(issue, [
      `${area}: blocked on reporter details (${missingContext}). Ask for version, repro steps, and evidence; downgrade or close if no actionable update comes back.${prSummary}`,
      `${area}: not actionable yet. Request the missing repro package and set a clear follow-up window before this stays stale.${prSummary}`,
      `${area}: triage is waiting on facts, not engineering work. Get the missing environment/repro data or move it out of the active bug queue.${prSummary}`
    ]);
  }
  if (discussionSignal === "workaround") {
    return stablePick(issue, [
      `${area}: workaround reduces immediate pressure. Publish it clearly, then decide whether the permanent ${scopeNote} fix belongs in this cycle.${latestSignal}${prSummary}`,
      `${area}: impact is partly contained by a workaround. Confirm customer exposure and whether the durable fix can wait.${latestSignal}${prSummary}`,
      `${area}: users have a path around the issue. Track whether the workaround is acceptable or if this still needs release-level attention.${latestSignal}${prSummary}`
    ]);
  }
  if (discussionSignal === "root-cause") {
    return stablePick(issue, [
      `${area}: investigation has narrowed the cause. Convert that into a fix owner, affected-version callout, and validation plan.${latestSignal}${prSummary}`,
      `${area}: root-cause signal is strong enough to leave discovery mode. Confirm scope, land the fix, and update the release/build note.${latestSignal}${prSummary}`,
      `${area}: manage this as closure work, not open-ended triage. Ask for the target fix vehicle and the validation evidence needed to close.${latestSignal}${prSummary}`
    ]);
  }
  if (discussionSignal === "repro-available") {
    return stablePick(issue, [
      `${area}: repro signal is good enough to proceed. Use it as the acceptance check and post pass/fail results after the fix is tested.${latestSignal}${prSummary}`,
      `${area}: triage has what it needs. Next move is owner assignment plus a validation update against the provided repro.${latestSignal}${prSummary}`,
      `${area}: the issue is actionable now. Keep the next update focused on fix ETA and whether the repro is resolved in the target build.${latestSignal}${prSummary}`
    ]);
  }
  if (/security|auth|permission|token/.test(text)) {
    return `${area}: possible auth/security impact. Confirm affected versions, align on severity, and keep this visible until the fix is verified.${prSummary}`;
  }
  if (/performance|slow|latency|timeout|memory|cpu/.test(text)) {
    return `${area}: performance impact is the main risk. Agree on the success threshold, then update the issue with before/after results.${prSummary}`;
  }
  if (/regression|crash|data loss/.test(text)) {
    return `${area}: likely reliability/regression impact. Identify the affected version, set the recovery owner, and confirm the fix before marking it green.${prSummary}`;
  }
  if (/install|upgrade|migration|release|version/.test(text)) {
    return `${area}: release/install flow may be affected. Confirm impacted versions and record whether the fix works across supported environments.${prSummary}`;
  }
  if (/accessibility|a11y|screen reader|keyboard/.test(text)) {
    return `${area}: accessibility behavior needs confirmation. Verify keyboard and screen-reader behavior on the affected path and capture the result in the issue.${prSummary}`;
  }
  if (/docs|documentation|readme/.test(text)) {
    return `${area}: documentation update appears to be the path to closure. Update the guidance, link it from the affected workflow, and close after reviewer confirmation.${prSummary}`;
  }
  if (status === "R") {
    return stablePick(issue, [
      `${area}: red because ownership or impact is unclear. Assign a clear owner, agree on the fix path, and state what evidence moves it back to yellow or green.${latestSignal}${prSummary}`,
      `${area}: needs leadership attention. Clarify owner, customer/release impact, and the date for the next meaningful update.${latestSignal}${prSummary}`,
      `${area}: risk is high mainly because the path forward is not crisp. Drive a decision on owner, priority, and closure criteria.${latestSignal}${prSummary}`
    ]);
  }
  if (status === "Y") {
    const clue = sentenceWith(`${issue.body || ""} ${signals.commentText || ""}`, /error|fail|broken|issue|expected|actual|steps|version/) || `${scopeNote} item needs closure evidence`;
    return stablePick(issue, [
      `${area}: yellow with a clear clue: ${clue}. Close the remaining gap and post the expected completion signal.${prSummary}`,
      `${area}: under control, but not green yet. Turn the current clue into validation evidence and an ETA.${prSummary}`,
      `${area}: active follow-up needed. Ask for the next concrete update: fix owner, validation result, or reason this can be downgraded.${prSummary}`
    ]);
  }
  return stablePick(issue, [
    `${area}: low risk based on current signal. Confirm expected behavior and close with the relevant test, documentation, or maintainer confirmation.${prSummary}`,
    `${area}: appears on track. Next move is a clean closure update with proof, not more triage.${prSummary}`,
    `${area}: no major blocker visible. Keep it moving by capturing final confirmation and closing the loop.${prSummary}`
  ]);
}

function inferRationale(issue, priority, status, latestCommentDate) {
  const theme = classifyTheme(issue);
  const age = daysBetween(issue.created_at);
  const staleDays = daysBetween(latestCommentDate || issue.updated_at || issue.created_at);
  const ownerSignal = issue.assignees?.length ? "owner assigned" : "no clear owner";
  const threadSignal = issue.comments ? `${issue.comments} comments` : "no discussion yet";
  return `${theme} issue, ${age}d open, ${staleDays}d since latest signal, ${ownerSignal}, ${threadSignal}; classified ${priority}/${status}.`;
}

function computeRiskScore(issue, priority, status, latestCommentDate) {
  const labels = issue.labels || [];
  const bodyLength = (issue.body || "").trim().length;
  const hasOwner = Boolean(issue.assignees?.length);
  const latestSignal = latestCommentDate || issue.updated_at || issue.created_at;
  const staleDays = daysBetween(latestSignal);
  const ageDays = daysBetween(issue.created_at);
  const text = issueText(issue);
  let score = status === "R" ? 78 : status === "Y" ? 52 : 22;

  if (priority === "P0") score += 12;
  else if (priority === "P1") score += 8;
  else if (priority === "P2") score += 3;
  if (/security|data loss|blocked|crash|regression|auth/.test(text)) score += 10;
  if (!hasOwner) score += 8;
  if (staleDays > 21) score += 10;
  else if (staleDays > 7) score += 5;
  if (ageDays > 30) score += 6;
  else if (ageDays > 14) score += 3;
  if (issue.comments > 8) score += 5;
  if (/resolved|fixed|duplicate|closed by|workaround/.test(text)) score -= 10;
  if (bodyLength < 80 && labels.length === 0) score += 4;

  score = Math.max(5, Math.min(99, score));
  return {
    score,
    label: score >= 75 ? "High" : score >= 45 ? "Medium" : "Low"
  };
}

function parseGithubIssuesUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (url.hostname !== "github.com") throw new Error("Paste a github.com issues URL.");
  const [owner, repo, area] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repo || area !== "issues") {
    throw new Error("Use a repository issues URL, for example /owner/repo/issues?q=...");
  }
  const pageQuery = url.searchParams.get("q") || "is:issue state:open";
  const normalizedQuery = pageQuery.includes("repo:") ? pageQuery : `repo:${owner}/${repo} ${pageQuery}`;
  return normalizedQuery;
}

async function githubFetch(url) {
  const requestUrl = window.location.protocol === "file:"
    ? url
    : `${GITHUB_API_PROXY_PATH}?url=${encodeURIComponent(url)}`;

  const response = await fetch(requestUrl, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (response.headers.get("x-copilot-github-token-used") === "true") {
    usedGithubToken = true;
  }

  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (response.status === 403 && remaining === "0") {
      throw new Error("GitHub rate limit reached. Start the local server with GITHUB_TOKEN, or wait for GitHub's unauthenticated limit to reset.");
    }
    throw new Error(`GitHub returned ${response.status}. Check the URL and try again.`);
  }

  return response.json();
}

async function fetchIssueSignals(issue) {
  const signals = {
    latestCommentDate: null,
    commentText: "",
    lastCommentSnippet: "",
    pullRequests: extractPullRequestsFromText(`${issue.body || ""} ${issue.html_url || ""}`)
  };

  if (issue.comments) {
    const lastPage = Math.max(1, Math.ceil(issue.comments / 5));
    const comments = await githubFetch(`${issue.comments_url}?per_page=5&page=${lastPage}`);
    signals.latestCommentDate = comments.at(-1)?.created_at || issue.updated_at;
    signals.commentText = comments.map((comment) => comment.body || "").join(" ");
    signals.lastCommentSnippet = cleanSnippet(comments.at(-1)?.body || "");
    signals.pullRequests = [
      ...new Set([
        ...signals.pullRequests,
        ...extractPullRequestsFromText(signals.commentText)
      ])
    ].slice(0, 3);
  }

  if (issue.timeline_url) {
    try {
      const timeline = await githubFetch(`${issue.timeline_url}?per_page=20`);
      const timelineText = timeline.map((event) => {
        const source = event.source?.issue?.html_url || event.source?.pull_request?.html_url || "";
        const subject = event.source?.issue?.title || event.source?.pull_request?.title || "";
        return `${event.event || ""} ${event.commit_id || ""} ${source} ${subject}`;
      }).join(" ");
      signals.pullRequests = [
        ...new Set([
          ...signals.pullRequests,
          ...extractPullRequestsFromText(timelineText)
        ])
      ].slice(0, 3);
    } catch (error) {
      // Timeline may be unavailable in unauthenticated mode; recent comments still provide useful signal.
    }
  }

  return signals;
}

function issueToSheetRow(issue, signals) {
  const latestCommentDate = signals.latestCommentDate;
  const priority = inferPriority(issue);
  const status = inferIssueStatus(issue, latestCommentDate, priority);
  const workload = inferWorkloadSize(issue);
  const risk = computeRiskScore(issue, priority, status.status, latestCommentDate);

  return {
    priority,
    issueTitle: issue.title,
    owner: inferOwner(issue),
    startDate: formatTrackerDate(issue.created_at),
    latestComment: formatRelativeAge(latestCommentDate),
    workloadSize: workload.size,
    dueDate: inferDueDate(issue, priority, status.status, workload),
    status: status.status,
    statusColor: status.color,
    riskScore: risk.score,
    riskLabel: risk.label,
    nextStep: inferStatusComment(issue, priority, status.status, workload, signals),
    rationale: inferRationale(issue, priority, status.status, latestCommentDate),
    url: issue.html_url
  };
}

function makeNextStepsUnique(rows) {
  const seenOpenings = new Map();
  return rows.map((row) => {
    const opening = row.nextStep.split(".")[0].trim();
    const count = seenOpenings.get(opening) || 0;
    seenOpenings.set(opening, count + 1);
    if (count === 0) return row;

    const title = cleanSnippet(row.issueTitle, 72);
    const detail = row.nextStep.includes(".") ? row.nextStep.slice(row.nextStep.indexOf(".") + 1).trim() : row.nextStep;
    const alternateOpenings = [
      `For "${title}", treat this as active follow-up`,
      `On "${title}", the next update should be specific`,
      `For this ticket, use "${title}" as the closure anchor`
    ];

    return {
      ...row,
      nextStep: `${alternateOpenings[count % alternateOpenings.length]}. ${detail}`
    };
  });
}

async function importGithubIssues(event) {
  event.preventDefault();
  const rawUrl = elements.githubUrl.value.trim();
  if (!rawUrl) return;

  try {
    elements.importGithub.disabled = true;
    elements.exportCsv.disabled = true;
    usedGithubToken = false;
    elements.githubStatus.textContent = "Fetching public issues, labels, recent comments, and PR signals without a token...";

    const query = parseGithubIssuesUrl(rawUrl);
    const apiUrl = `https://api.github.com/search/issues?q=${encodeURIComponent(query)}&sort=updated&order=desc&per_page=${ISSUE_LIMIT}`;
    const payload = await githubFetch(apiUrl);
    const issues = payload.items.filter((issue) => !issue.pull_request).slice(0, ISSUE_LIMIT);

    const rows = await Promise.all(issues.map(async (issue) => {
      const signals = await fetchIssueSignals(issue);
      return issueToSheetRow(issue, signals);
    }));
    const finalRows = makeNextStepsUnique(rows);

    renderActionSheet(sortActionSheet(finalRows));
    scrollToActionSheet();
    const githubTokenNote = usedGithubToken
      ? "GitHub token was used server-side for higher rate limits."
      : "No GitHub token was used; demo mode is capped at 8 rows.";
    elements.githubStatus.textContent = `Generated ${finalRows.length} rows from public GitHub issues. ${githubTokenNote}`;
  } catch (error) {
    elements.githubStatus.textContent = error.message;
  } finally {
    elements.importGithub.disabled = false;
  }
}

function scrollToActionSheet() {
  elements.tableWrap.scrollIntoView({
    behavior: "smooth",
    block: "start"
  });
}

function sortActionSheet(rows) {
  return rows.slice().sort((a, b) => {
    const priorityDelta = priorityRank(a.priority) - priorityRank(b.priority);
    if (priorityDelta !== 0) return priorityDelta;
    return b.riskScore - a.riskScore;
  });
}

function riskLabel(score) {
  if (score >= 75) return "High";
  if (score >= 45) return "Medium";
  return "Low";
}

function riskClass(score) {
  if (score >= 75) return "risk-high";
  if (score >= 45) return "risk-medium";
  return "risk-low";
}

function renderTriageSummary(rows) {
  const reds = rows.filter((row) => normalizeStatusColor(row.status) === "red").length;
  const yellows = rows.filter((row) => normalizeStatusColor(row.status) === "yellow").length;
  const unassigned = rows.filter((row) => row.owner === "Unassigned").length;
  const topPriority = rows.slice().sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority))[0]?.priority || "P3";
  const largeWork = rows.filter((row) => row.workloadSize.startsWith("L") || row.workloadSize.startsWith("XL")).length;
  const averageRisk = rows.length
    ? Math.round(rows.reduce((sum, row) => sum + Number(row.riskScore || 0), 0) / rows.length)
    : 0;

  elements.triageSummary.innerHTML = [
    ["Top Priority", topPriority],
    ["Red / Yellow", `${reds} / ${yellows}`],
    ["Unassigned", unassigned],
    ["Large Work", largeWork],
    ["Avg Risk Score", `${averageRisk}% ${riskLabel(averageRisk)}`]
  ].map(([label, value]) => `
    <div>
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </div>
  `).join("");
}

function renderActionSheet(rows) {
  currentActionSheet = sortActionSheet(rows);
  renderTriageSummary(rows);
  elements.emptyState.hidden = true;
  elements.tableWrap.hidden = false;
  elements.exportCsv.disabled = rows.length === 0;

  elements.actionSheetBody.innerHTML = currentActionSheet.map((row, index) => `
    <tr>
      <td contenteditable="true" data-row="${index}" data-field="priority" class="priority-cell">${escapeHtml(row.priority)}</td>
      <td contenteditable="true" data-row="${index}" data-field="issueTitle">
        <a class="issue-link" href="${escapeHtml(row.url)}" target="_blank" rel="noreferrer">${escapeHtml(row.issueTitle)}</a>
      </td>
      <td contenteditable="true" data-row="${index}" data-field="owner">${escapeHtml(row.owner)}</td>
      <td contenteditable="true" data-row="${index}" data-field="startDate">${escapeHtml(row.startDate)}</td>
      <td contenteditable="true" data-row="${index}" data-field="latestComment">${escapeHtml(row.latestComment)}</td>
      <td contenteditable="true" data-row="${index}" data-field="workloadSize">${escapeHtml(row.workloadSize)}</td>
      <td contenteditable="true" data-row="${index}" data-field="status" class="status-cell">
        <span class="status-badge ${escapeHtml(row.statusColor)}">${escapeHtml(row.status)}</span>
      </td>
      <td contenteditable="true" data-row="${index}" data-field="riskScore">
        <div class="risk-cell">
          <strong>${escapeHtml(row.riskScore)}%</strong>
          <span class="${escapeHtml(riskClass(Number(row.riskScore)))}">${escapeHtml(row.riskLabel)}</span>
        </div>
      </td>
      <td contenteditable="true" data-row="${index}" data-field="nextStep" class="comment-cell">${escapeHtml(row.nextStep)}</td>
      <td contenteditable="true" data-row="${index}" data-field="rationale" class="rationale-cell">${escapeHtml(row.rationale)}</td>
    </tr>
  `).join("");
}

function normalizeStatusColor(status) {
  const normalized = status.trim().toUpperCase();
  if (normalized === "R" || normalized === "RED" || normalized === "DELAYED" || normalized === "BLOCKED") return "red";
  if (normalized === "Y" || normalized === "YELLOW" || normalized === "IN PROGRESS" || normalized === "AT RISK") return "yellow";
  return "green";
}

elements.actionSheetBody.addEventListener("input", (event) => {
  const cell = event.target.closest("[data-row][data-field]");
  if (!cell) return;
  const row = currentActionSheet[Number(cell.dataset.row)];
  if (!row) return;
  const field = cell.dataset.field;
  row[field] = cell.innerText.trim().replace(/%.*$/, "");

  if (field === "status") {
    const color = normalizeStatusColor(row.status);
    row.statusColor = color;
    const badge = cell.querySelector(".status-badge");
    if (badge) {
      badge.classList.remove("red", "yellow", "green");
      badge.classList.add(color);
      badge.textContent = row.status;
    }
  }

  if (field === "riskScore") {
    const numericRisk = Number.parseInt(row.riskScore, 10);
    row.riskScore = Number.isFinite(numericRisk) ? numericRisk : 0;
    row.riskLabel = riskLabel(row.riskScore);
  }

  renderTriageSummary(currentActionSheet);
});

function exportActionSheetCsv() {
  if (!currentActionSheet.length) {
    elements.githubStatus.textContent = "Generate a table before exporting CSV.";
    return;
  }

  const header = ["P", "Item", "Owner", "Open Date", "Latest Comment", "Workload Size", "Status", "Risk Score", "Next Step", "Rationale", "URL"];
  const csvRows = [header, ...currentActionSheet.map((row) => [
    row.priority,
    row.issueTitle,
    row.owner,
    row.startDate,
    row.latestComment,
    row.workloadSize,
    row.status,
    `${row.riskScore}% ${row.riskLabel}`,
    row.nextStep,
    row.rationale,
    row.url
  ])];
  const csv = csvRows
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });

  if (currentCsvUrl) {
    URL.revokeObjectURL(currentCsvUrl);
  }

  const url = URL.createObjectURL(blob);
  currentCsvUrl = url;
  elements.csvPreview.value = csv;
  elements.downloadCsv.href = url;
  elements.exportPanel.hidden = false;
  elements.githubStatus.textContent = `CSV is ready with ${currentActionSheet.length} edited rows. Use Download CSV or Copy CSV below.`;

  const link = document.createElement("a");
  link.href = url;
  link.download = "github-action-sheet.csv";
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
    elements.githubStatus.textContent = `CSV is ready with ${currentActionSheet.length} edited rows. If no download appeared, use Download CSV or Copy CSV below.`;
  } catch (error) {
    window.open(`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`, "_blank");
    elements.githubStatus.textContent = "Direct download was blocked. Use Download CSV or Copy CSV below.";
  }
  window.setTimeout(() => {
    link.remove();
  }, 1000);
}

async function copyCsvToClipboard() {
  const csv = elements.csvPreview.value;
  if (!csv) {
    elements.githubStatus.textContent = "Export CSV first, then copy.";
    return;
  }

  try {
    await navigator.clipboard.writeText(csv);
    elements.githubStatus.textContent = "Copied CSV to clipboard.";
  } catch (error) {
    elements.csvPreview.select();
    document.execCommand("copy");
    elements.githubStatus.textContent = "Selected CSV preview. Copy it manually if clipboard access was blocked.";
  }
}

elements.githubUrl.value = "https://github.com/microsoft/vscode/issues?q=is%3Aissue%20state%3Aopen%20label%3Abug";
elements.form.addEventListener("submit", importGithubIssues);
elements.exportCsv.addEventListener("click", exportActionSheetCsv);
elements.copyCsv.addEventListener("click", copyCsvToClipboard);
