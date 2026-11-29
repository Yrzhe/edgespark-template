import { ctx, secret, vars } from "edgespark";
import type { SecretKey } from "@defs";
import { localOwnerEmail } from "./localIdentity";

const developmentSecrets: Record<SecretKey, string> = {
  MGMT_TOKEN_SECRET: "agentdraft-local-management",
  DRAFTS_COOKIE_SECRET: "agentdraft-local-cookies",
  DRAFTS_LINK_SECRET: "agentdraft-local-links",
};

export function isLocalDevelopment() {
  return (ctx.environment as string) === "dev";
}

export function appSecret(key: SecretKey) {
  return secret.get(key) || (isLocalDevelopment() ? developmentSecrets[key] : null);
}

export function configuredOwnerEmail() {
  return (vars.get("OWNER_EMAIL") || (isLocalDevelopment() ? localOwnerEmail : null))?.toLowerCase() ?? null;
}

export function isOwnerEmail(email?: string | null) {
  const configured = configuredOwnerEmail();
  return configured !== null && email?.toLowerCase() === configured;
}
