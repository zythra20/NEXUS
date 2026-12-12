import fs from "node:fs";
import path from "node:path";
import { NexusError } from "./errors.js";
import {
  validateAgentSpec,
  validatePermissionProfile,
  validateWorkflowSpec,
} from "./schemas.js";
import type { AgentSpec, PermissionProfile, WorkflowSpec } from "./schemas.js";
import { parseSkillFrontmatter, parseSpecDocument } from "./yaml-parser.js";

export interface SkillMetadata {
  name: string;
  description: string;
  body: string;
  filePath: string;
}

export class SpecRegistry {
  private readonly agents = new Map<string, AgentSpec>();
  private readonly policies = new Map<string, PermissionProfile>();
  private readonly workflows = new Map<string, WorkflowSpec>();
  private readonly skills = new Map<string, SkillMetadata>();

  loadWorkspace(workspaceDir: string): void {
    this.agents.clear();
    this.policies.clear();
    this.workflows.clear();
    this.skills.clear();

    const nexusDir = path.join(workspaceDir, ".nexus");
    if (!fs.existsSync(nexusDir)) {
      return;
    }

    this.loadDir(path.join(nexusDir, "policies"), (raw, fp) => {
      const policy = validatePermissionProfile(raw, fp);
      this.policies.set(policy.id, policy);
    });

    this.loadDir(path.join(nexusDir, "agents"), (raw, fp) => {
      const agent = validateAgentSpec(raw, fp);
      this.agents.set(agent.id, agent);
    });

    this.loadDir(path.join(nexusDir, "workflows"), (raw, fp) => {
      const wf = validateWorkflowSpec(raw, fp);
      this.workflows.set(wf.id, wf);
    });

    // Merge .nexus/custom/ overrides without modifying base files
    const customAgentsDir = path.join(nexusDir, "custom", "agents");
    this.loadDir(customAgentsDir, (raw, fp) => {
      const agent = validateAgentSpec(raw, fp);
      this.agents.set(agent.id, agent);
    });

    const skillsDir = path.join(nexusDir, "skills");
    if (fs.existsSync(skillsDir)) {
      for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const skillFile = path.join(skillsDir, entry.name, "SKILL.md");
        if (fs.existsSync(skillFile)) {
          const content = fs.readFileSync(skillFile, "utf8");
          const parsed = parseSkillFrontmatter(content, skillFile);
          this.skills.set(parsed.name, { ...parsed, filePath: skillFile });
        }
      }
    }
  }

  private loadDir(dir: string, onSpec: (raw: unknown, filePath: string) => void): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(ya?ml|json)$/i.test(entry.name)) continue;
      const fp = path.join(dir, entry.name);
      const raw = parseSpecDocument(fs.readFileSync(fp, "utf8"), fp);
      onSpec(raw, fp);
    }
  }

  getAgent(id: string): AgentSpec {
    const found = this.agents.get(id);
    if (!found) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `AgentSpec not found: ${id}`);
    }
    return found;
  }

  getPolicy(id: string): PermissionProfile {
    const found = this.policies.get(id);
    if (!found) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `PermissionProfile not found: ${id}`);
    }
    return found;
  }

  getWorkflow(id: string): WorkflowSpec {
    const found = this.workflows.get(id);
    if (!found) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `WorkflowSpec not found: ${id}`);
    }
    return found;
  }

  getSkill(name: string): SkillMetadata {
    const found = this.skills.get(name);
    if (!found) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Skill not found: ${name}`);
    }
    return found;
  }

  listAgents(): AgentSpec[] {
    return Array.from(this.agents.values());
  }

  listPolicies(): PermissionProfile[] {
    return Array.from(this.policies.values());
  }

  listWorkflows(): WorkflowSpec[] {
    return Array.from(this.workflows.values());
  }

  listSkills(): SkillMetadata[] {
    return Array.from(this.skills.values());
  }
}
