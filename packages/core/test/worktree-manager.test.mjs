import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NexusError, TraceLogger, WorktreeManager } from "../dist/index.js";

function initTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-wt-"));
  execFileSync("git", ["init"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "nexus@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "NEXUS Test"], { cwd: dir });
  fs.writeFileSync(path.join(dir, ".gitignore"), ".nexus/\n", "utf8");
  fs.writeFileSync(path.join(dir, "base.txt"), "initial\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

describe("WorktreeManager (T-011 / TC-03)", () => {
  it("TC-03: creates isolated worktrees and merges independent changes sequentially", async () => {
    const repo = initTempGitRepo();
    try {
      const traceLogger = new TraceLogger(repo);
      const mgr = new WorktreeManager(repo, traceLogger);

      const wt1 = await mgr.createWorktree("run-wt-01", "task-a", "coder");
      const wt2 = await mgr.createWorktree("run-wt-01", "task-b", "coder");

      assert.ok(fs.existsSync(wt1.worktree_path));
      assert.ok(fs.existsSync(wt2.worktree_path));

      fs.writeFileSync(path.join(wt1.worktree_path, "fileA.txt"), "from A\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: wt1.worktree_path });
      execFileSync("git", ["commit", "-m", "task A"], { cwd: wt1.worktree_path });

      fs.writeFileSync(path.join(wt2.worktree_path, "fileB.txt"), "from B\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: wt2.worktree_path });
      execFileSync("git", ["commit", "-m", "task B"], { cwd: wt2.worktree_path });

      const [m1, m2] = await Promise.all([
        mgr.mergeWorktreeSequential("run-wt-01", "task-a"),
        mgr.mergeWorktreeSequential("run-wt-01", "task-b"),
      ]);
      assert.equal(m1.merged, true);
      assert.equal(m2.merged, true);

      assert.equal(fs.readFileSync(path.join(repo, "fileA.txt"), "utf8"), "from A\n");
      assert.equal(fs.readFileSync(path.join(repo, "fileB.txt"), "utf8"), "from B\n");

      await mgr.cleanupWorktree("run-wt-01", "task-a", true);
      await mgr.cleanupWorktree("run-wt-01", "task-b", true);
      assert.equal(fs.existsSync(wt1.worktree_path), false);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("aborts merge cleanly on conflict with NEXUS_ERR_WORKTREE_CONFLICT and keeps branch intact", async () => {
    const repo = initTempGitRepo();
    try {
      const mgr = new WorktreeManager(repo);
      const wt1 = await mgr.createWorktree("run-wt-02", "task-1");
      const wt2 = await mgr.createWorktree("run-wt-02", "task-2");

      fs.writeFileSync(path.join(wt1.worktree_path, "base.txt"), "change 1\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: wt1.worktree_path });
      execFileSync("git", ["commit", "-m", "c1"], { cwd: wt1.worktree_path });

      fs.writeFileSync(path.join(wt2.worktree_path, "base.txt"), "change 2\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: wt2.worktree_path });
      execFileSync("git", ["commit", "-m", "c2"], { cwd: wt2.worktree_path });

      await mgr.mergeWorktreeSequential("run-wt-02", "task-1");

      await assert.rejects(
        () => mgr.mergeWorktreeSequential("run-wt-02", "task-2"),
        (err) => err instanceof NexusError && err.code === "NEXUS_ERR_WORKTREE_CONFLICT",
      );

      // Repo remains clean (merge was aborted) and branch still exists
      const status = execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" });
      assert.equal(status.trim(), "");
      const branches = execFileSync("git", ["branch", "--list", wt2.branch], { cwd: repo, encoding: "utf8" });
      assert.ok(branches.includes(wt2.branch));
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
