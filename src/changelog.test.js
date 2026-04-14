/**
 * Release Pilot — Changelog generator tests
 *
 * Uses Node.js built-in test runner (node --test).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateChangelog } from "./changelog.js";

const makeCommit = (msg, sha = "abc1234567890") => ({
  sha,
  message: msg,
  shortMessage: msg.split("\n")[0],
  author: "testuser",
  url: `https://github.com/test/repo/commit/${sha}`,
});

describe("generateChangelog", () => {
  it("generates changelog with conventional commits", () => {
    const commits = [
      makeCommit("feat(api): add pagination support", "aaa1111"),
      makeCommit("fix(auth): token refresh race condition", "bbb2222"),
      makeCommit("docs: update README", "ccc3333"),
    ];

    const result = generateChangelog(commits, "v1.1.0", "v1.0.0");

    assert.match(result, /## v1\.1\.0/);
    assert.match(result, /v1\.0\.0\.\.\.v1\.1\.0/);
    assert.match(result, /🚀 Features/);
    assert.match(result, /add pagination support/);
    assert.match(result, /🐛 Bug Fixes/);
    assert.match(result, /token refresh race condition/);
    assert.match(result, /📚 Documentation/);
    assert.match(result, /update README/);
    assert.match(result, /👥 Contributors/);
    assert.match(result, /testuser/);
  });

  it("handles non-conventional commits gracefully", () => {
    const commits = [
      makeCommit("just a random commit message", "ddd4444"),
      makeCommit("another one without a prefix", "eee5555"),
    ];

    const result = generateChangelog(commits, "v0.1.0", null);

    assert.match(result, /## v0\.1\.0/);
    assert.match(result, /📝 Other Changes/);
    assert.match(result, /just a random commit message/);
  });

  it("detects breaking changes from bang syntax", () => {
    const commits = [
      makeCommit("feat!: remove deprecated v1 API", "fff6666"),
    ];

    const result = generateChangelog(commits, "v2.0.0", "v1.9.0");

    assert.match(result, /💥 Breaking Changes/);
    assert.match(result, /remove deprecated v1 API/);
  });

  it("detects breaking changes from commit body", () => {
    const commits = [
      makeCommit(
        "feat(api): new auth flow\n\nBREAKING CHANGE: tokens are now JWT",
        "ggg7777"
      ),
    ];

    const result = generateChangelog(commits, "v3.0.0", "v2.0.0");

    assert.match(result, /💥 Breaking Changes/);
  });

  it("returns minimal output for empty commits", () => {
    const result = generateChangelog([], "v1.0.0", null);

    assert.match(result, /## v1\.0\.0/);
    assert.match(result, /No commits found/);
  });

  it("includes scoped commit formatting", () => {
    const commits = [
      makeCommit("feat(webhook): add retry logic", "hhh8888"),
    ];

    const result = generateChangelog(commits, "v1.2.0", "v1.1.0");

    assert.match(result, /\*\*webhook:\*\*/);
    assert.match(result, /add retry logic/);
  });

  it("deduplicates contributor names", () => {
    const commits = [
      { ...makeCommit("feat: one", "i111"), author: "alice" },
      { ...makeCommit("feat: two", "j222"), author: "alice" },
      { ...makeCommit("fix: three", "k333"), author: "bob" },
    ];

    const result = generateChangelog(commits, "v1.0.0", null);

    // alice should appear once, bob once
    const aliceMatches = result.match(/- alice/g);
    assert.equal(aliceMatches?.length, 1);
    assert.match(result, /- bob/);
  });
});
