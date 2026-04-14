/**
 * Release Pilot — Tag Push Handler
 *
 * Orchestrates the full release flow when a matching tag is pushed:
 *   1. Authenticate as the installation
 *   2. Gather commits since previous tag
 *   3. Generate changelog
 *   4. Create GitHub Release
 *   5. (Optional) Create deployment record
 *   6. (Optional) Open PR to update CHANGELOG.md
 */

import config from "../config.js";
import logger from "../logger.js";
import { getInstallationOctokit } from "../auth.js";
import { generateChangelog } from "../changelog.js";
import { createChangelogPr } from "../changelog-pr.js";

/**
 * @param {object} params
 * @param {object} params.payload — GitHub webhook payload
 * @param {string} params.tag     — Parsed tag name (e.g. "v1.2.3")
 */
export async function handleTagPush({ payload, tag }) {
  const { repository } = payload;
  const owner = repository.owner.login || repository.owner.name;
  const repo = repository.name;
  const installationId =
    payload.installation?.id ?? (await resolveInstallation(owner, repo));

  if (!installationId) {
    logger.error({ owner, repo }, "No installation ID — cannot proceed");
    return;
  }

  const octokit = await getInstallationOctokit(installationId);

  // -----------------------------------------------------------------------
  // 1. Find the previous tag to scope the changelog
  // -----------------------------------------------------------------------
  const previousTag = await findPreviousTag(octokit, owner, repo, tag);
  logger.info({ tag, previousTag: previousTag || "(none)" }, "Tag range");

  // -----------------------------------------------------------------------
  // 2. Collect commits between previous tag and this tag
  // -----------------------------------------------------------------------
  const commits = await getCommitsBetween(
    octokit,
    owner,
    repo,
    previousTag,
    tag
  );
  logger.info({ commitCount: commits.length }, "Commits collected");

  // -----------------------------------------------------------------------
  // 3. Generate changelog body
  // -----------------------------------------------------------------------
  const changelog = generateChangelog(commits, tag, previousTag);

  // -----------------------------------------------------------------------
  // 4. Detect pre-release (e.g. v1.0.0-rc.1, v2.0.0-beta.3)
  // -----------------------------------------------------------------------
  const isPrerelease =
    config.markPrerelease && /-(alpha|beta|rc|dev|canary)\b/i.test(tag);

  // -----------------------------------------------------------------------
  // 5. Create the GitHub Release
  // -----------------------------------------------------------------------
  const release = await octokit.rest.repos.createRelease({
    owner,
    repo,
    tag_name: tag,
    name: `Release ${tag}`,
    body: changelog,
    draft: config.draftRelease,
    prerelease: isPrerelease,
    generate_release_notes: false, // we build our own
  });

  logger.info(
    { releaseId: release.data.id, url: release.data.html_url },
    "GitHub Release created"
  );

  // -----------------------------------------------------------------------
  // 6. Create deployment record (optional)
  // -----------------------------------------------------------------------
  if (config.trackDeployments) {
    await createDeployment(octokit, owner, repo, tag, release.data);
  }

  // -----------------------------------------------------------------------
  // 7. Open changelog PR (optional)
  // -----------------------------------------------------------------------
  if (config.createChangelogPr) {
    await createChangelogPr(octokit, owner, repo, tag, changelog);
  }

  logger.info({ tag, repo: `${owner}/${repo}` }, "Release flow complete");
}

// ===========================================================================
// Supporting functions
// ===========================================================================

/**
 * Resolve installation ID when it's not in the payload (e.g. "create" events).
 */
async function resolveInstallation(owner, repo) {
  try {
    const { Octokit } = await import("@octokit/rest");
    const { createAppAuth } = await import("@octokit/auth-app");
    const appOctokit = new Octokit({
      authStrategy: createAppAuth,
      auth: { appId: config.appId, privateKey: config.privateKey },
    });

    const { data } = await appOctokit.rest.apps.getRepoInstallation({
      owner,
      repo,
    });
    return data.id;
  } catch (err) {
    logger.error({ err, owner, repo }, "Failed to resolve installation");
    return null;
  }
}

/**
 * Find the tag immediately before the current one by listing tags and
 * picking the most recent that isn't the current tag.
 */
async function findPreviousTag(octokit, owner, repo, currentTag) {
  try {
    const { data: tags } = await octokit.rest.repos.listTags({
      owner,
      repo,
      per_page: 50,
    });

    const previous = tags.find((t) => t.name !== currentTag);
    return previous?.name || null;
  } catch (err) {
    logger.warn({ err }, "Could not list tags — changelog will include all commits");
    return null;
  }
}

/**
 * Get commits between two tags (or all commits if no previous tag).
 * Uses the compare API when we have a base, otherwise lists recent commits.
 */
async function getCommitsBetween(octokit, owner, repo, baseTag, headTag) {
  try {
    if (baseTag) {
      const { data } = await octokit.rest.repos.compareCommitsWithBasehead({
        owner,
        repo,
        basehead: `${baseTag}...${headTag}`,
      });
      return data.commits.map(normalizeCommit);
    }

    // No previous tag — get the last 100 commits
    const { data } = await octokit.rest.repos.listCommits({
      owner,
      repo,
      sha: headTag,
      per_page: 100,
    });
    return data.map(normalizeCommit);
  } catch (err) {
    logger.error({ err }, "Failed to fetch commits");
    return [];
  }
}

/**
 * Normalize commit data to a consistent shape.
 */
function normalizeCommit(commit) {
  const msg = commit.commit?.message || "";
  return {
    sha: commit.sha,
    message: msg,
    shortMessage: msg.split("\n")[0],
    author: commit.commit?.author?.name || commit.author?.login || "unknown",
    url: commit.html_url,
  };
}

/**
 * Create a GitHub Deployment + set status to success.
 */
async function createDeployment(octokit, owner, repo, tag, release) {
  try {
    const { data: deployment } = await octokit.rest.repos.createDeployment({
      owner,
      repo,
      ref: tag,
      environment: config.deploymentEnvironment,
      description: `Release ${tag}`,
      auto_merge: false,
      required_contexts: [], // skip status checks — this is a release record
    });

    // If deployment was created (not a 202 merge conflict), set status
    if (deployment.id) {
      await octokit.rest.repos.createDeploymentStatus({
        owner,
        repo,
        deployment_id: deployment.id,
        state: "success",
        environment_url: release.html_url,
        description: `Released ${tag}`,
      });

      logger.info(
        { deploymentId: deployment.id },
        "Deployment record created"
      );
    }
  } catch (err) {
    // Don't fail the release if deployment tracking fails
    logger.warn({ err }, "Deployment tracking failed (non-fatal)");
  }
}
