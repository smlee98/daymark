export type ScmCapability = "projects" | "issues" | "notes" | "milestones" | "write" | "wiki" | "webhooks" | "members";
export interface ScmCapabilities {
  scm_type?: string | null;
  capabilities?: string[];
}

export function hasScmCapability(provider: ScmCapabilities, capability: ScmCapability): boolean {
  if (provider.capabilities) return provider.capabilities.includes(capability);
  // Older responses supported GitLab only; known GitHub connections stay read-only.
  if (provider.scm_type === "github") return ["projects", "issues", "notes", "milestones"].includes(capability);
  return provider.scm_type === "gitlab" || provider.scm_type === undefined;
}
