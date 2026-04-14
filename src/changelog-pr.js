/**
 * Release Pilot — Changelog PR Creator
 *
 * Creates a branch, updates (or creates) CHANGELOG.md with the new release
 * entry, commits the change, and opens a pull request against the default branch.
 */

import config from "./config.js";
import logger from "./logger.js";

/**
 * Open a PR that prepends the changelog entry to CHANGELOG.md.
 *
 * @param {Octokit} octokit   — Authenticated Octokit instance
 * @param {string}  owner     — Repository owner
 * @param {string}  repo      — Repository name
 * @param {string}  tag       — Tag name (e.g. "v1.2.3")
 * @param {string}  changelog — Markdown changelog body
 */
export async function createChangelogPr(octokit, owner, repo, tag, changelog) {
  const branchName = `release-pilot/changelog-${tag}`;
  const filePath = "CHANGELOG.md";
  const defaultBranch = config.defaultBranch;

  try {
    // -----------------------------------------------------------------
    // 1. Get the SHA of the default branch HEAD
    // -----------------------------------------------------------------
    const { data: ref } = await octokit.rest.git.getRef({
      owner,
      repo,
      ref: `heads/${defaultBranch}`,
    });
    const baseSha = ref.object.sha;

    // -----------------------------------------------------------------
    // 2. Create a new branch from HEAD
    // -----------------------------------------------------------------
    await octokit.rest.git.createRef({
      owner,
      repo,
      ref: `refs/heads/${branchName}`,
      sha: baseSha,
    });

    logger.debug({ branchName }, "Branch created");

    // -----------------------------------------------------------------
    // 3. Read existing CHANGELOG.md (if it exists)
    // -----------------------------------------------------------------
    let existingContent = "";
    let existingSha = null;

    try {
      const { data: file } = await octokit.rest.repos.getContent({
        owner,
        repo,
        path: filePath,
        ref: branchName,
      });
      existingContent = Buffer.from(file.content, "base64").toString("utf8");
      existingSha = file.sha;
    } catch (err) {
      if (err.status !== 404) throw err;
      // File doesn't exist yet — we'll create it
      logger.debug("CHANGELOG.md does not exist — will create it");
    }

    // -----------------------------------------------------------------
    // 4. Prepend new changelog entry
    // -----------------------------------------------------------------
    const header = "# Changelog\n\n";
    let newContent;

    if (existingContent) {
      // Insert after the header, or prepend if no header found
      if (existingContent.startsWith("# Changelog")) {
        const afterHeader = existingContent.replace(
          /^# Changelog\n*/,
          ""
        );
        newContent = `${header}${changelog}\n${afterHeader}`;
      } else {
        newContent = `${header}${changelog}\n${existingContent}`;
      }
    } else {
      newContent = `${header}${changelog}\n`;
    }

    // -----------------------------------------------------------------
    // 5. Commit the updated file
    // -----------------------------------------------------------------
    const commitParams = {
      owner,
      repo,
      path: filePath,
      message: `docs: update CHANGELOG.md for ${tag}`,
      content: Buffer.from(newContent, "utf8").toString("base64"),
      branch: branchName,
    };

    if (existingSha) {
      commitParams.sha = existingSha;
    }

    await octokit.rest.repos.createOrUpdateFileContents(commitParams);

    logger.debug("CHANGELOG.md committed");

    // -----------------------------------------------------------------
    // 6. Open the pull request
    // -----------------------------------------------------------------
    const { data: pr } = await octokit.rest.pulls.create({
      owner,
      repo,
      title: `docs: update changelog for ${tag}`,
      body:
        `## Changelog Update\n\n` +
        `This PR was automatically created by **Release Pilot** ` +
        `to update the changelog for release \`${tag}\`.\n\n` +
        `### Changes\n\n${changelog}`,
      head: branchName,
      base: defaultBranch,
    });

    logger.info(
      { prNumber: pr.number, url: pr.html_url },
      "Changelog PR created"
    );

    return pr;
  } catch (err) {
    // Don't fail the release if the changelog PR fails
    logger.error({ err, tag }, "Failed to create changelog PR (non-fatal)");
    return null;
  }
}
