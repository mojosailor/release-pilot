/**
 * Release Pilot — Changelog Generator
 *
 * Parses commits using Conventional Commits format and groups them
 * into categories. Falls back gracefully for non-conventional messages.
 *
 * Format:
 *   feat(scope): description   → 🚀 Features
 *   fix(scope): description    → 🐛 Bug Fixes
 *   perf: description          → ⚡ Performance
 *   docs: description          → 📚 Documentation
 *   refactor: description      → ♻️  Refactoring
 *   test: description          → 🧪 Tests
 *   chore: description         → 🔧 Chores
 *   BREAKING CHANGE:           → 💥 Breaking Changes
 */

// ---------------------------------------------------------------------------
// Conventional Commit parser
// ---------------------------------------------------------------------------

const CC_REGEX = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)/;

const CATEGORIES = {
  feat: { emoji: "🚀", title: "Features" },
  fix: { emoji: "🐛", title: "Bug Fixes" },
  perf: { emoji: "⚡", title: "Performance" },
  docs: { emoji: "📚", title: "Documentation" },
  refactor: { emoji: "♻️", title: "Refactoring" },
  test: { emoji: "🧪", title: "Tests" },
  chore: { emoji: "🔧", title: "Chores" },
  ci: { emoji: "⚙️", title: "CI/CD" },
  style: { emoji: "💄", title: "Styling" },
  build: { emoji: "📦", title: "Build" },
};

/**
 * Parse a single commit message into a structured object.
 */
function parseCommit(commit) {
  const match = CC_REGEX.exec(commit.shortMessage);

  if (!match) {
    return {
      ...commit,
      type: "other",
      scope: null,
      breaking: false,
      description: commit.shortMessage,
    };
  }

  const [, type, scope, bang, description] = match;
  const breaking =
    !!bang || commit.message.includes("BREAKING CHANGE");

  return {
    ...commit,
    type: type.toLowerCase(),
    scope: scope || null,
    breaking,
    description: description.trim(),
  };
}

/**
 * Generate a Markdown changelog from an array of commits.
 *
 * @param {Array} commits     — Normalized commit objects
 * @param {string} tag        — Current tag name
 * @param {string|null} prevTag — Previous tag name (or null for first release)
 * @returns {string} — Markdown changelog body
 */
export function generateChangelog(commits, tag, prevTag) {
  if (!commits.length) {
    return `## ${tag}\n\nNo commits found for this release.\n`;
  }

  const parsed = commits.map(parseCommit);

  // Separate breaking changes
  const breaking = parsed.filter((c) => c.breaking);

  // Group by category
  const groups = {};
  for (const commit of parsed) {
    const key = commit.type;
    if (!groups[key]) groups[key] = [];
    groups[key].push(commit);
  }

  // Build Markdown
  const lines = [];

  // Header
  const date = new Date().toISOString().split("T")[0];
  lines.push(`## ${tag} (${date})`);
  lines.push("");

  if (prevTag) {
    lines.push(`**Full Changelog**: \`${prevTag}...${tag}\``);
    lines.push("");
  }

  // Breaking changes first
  if (breaking.length) {
    lines.push("### 💥 Breaking Changes");
    lines.push("");
    for (const c of breaking) {
      lines.push(formatCommitLine(c));
    }
    lines.push("");
  }

  // Categorized sections
  const categoryOrder = [
    "feat",
    "fix",
    "perf",
    "docs",
    "refactor",
    "test",
    "ci",
    "build",
    "style",
    "chore",
  ];

  for (const type of categoryOrder) {
    const items = groups[type];
    if (!items?.length) continue;

    const cat = CATEGORIES[type] || { emoji: "📌", title: type };
    lines.push(`### ${cat.emoji} ${cat.title}`);
    lines.push("");
    for (const c of items) {
      lines.push(formatCommitLine(c));
    }
    lines.push("");
  }

  // Uncategorized (non-conventional commits)
  if (groups.other?.length) {
    lines.push("### 📝 Other Changes");
    lines.push("");
    for (const c of groups.other) {
      lines.push(formatCommitLine(c));
    }
    lines.push("");
  }

  // Footer with contributor list
  const authors = [...new Set(parsed.map((c) => c.author))];
  if (authors.length) {
    lines.push("### 👥 Contributors");
    lines.push("");
    lines.push(authors.map((a) => `- ${a}`).join("\n"));
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Format a single commit as a Markdown list item.
 */
function formatCommitLine(commit) {
  const scope = commit.scope ? `**${commit.scope}:** ` : "";
  const sha = commit.sha ? ` ([\`${commit.sha.slice(0, 7)}\`](${commit.url}))` : "";
  return `- ${scope}${commit.description}${sha}`;
}
