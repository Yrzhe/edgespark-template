import { Hono } from "hono";
import assets from "../lib/agentAssets.json";

export const agentRoutes = new Hono();

function publicAsset(body: string, contentType: string, download?: string) {
  const headers = new Headers({
    "Content-Type": contentType + "; charset=utf-8",
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  if (download) headers.set("Content-Disposition", 'attachment; filename="' + download + '"');
  return new Response(body, { headers });
}

agentRoutes.get("/llms.txt", () => publicAsset(assets.docs, "text/plain"));
agentRoutes.get("/agentdraft-skill.md", () => publicAsset(assets.skill, "text/markdown"));
agentRoutes.get("/agentdraft.mjs", () => publicAsset(assets.cli, "application/javascript", "agentdraft.mjs"));
