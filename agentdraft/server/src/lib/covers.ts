import { Parser } from "htmlparser2";
import { invalid } from "./http";
import { normalizeSitePath } from "./pathNormalize";
import type { ManifestEntry } from "./deploy";

export function imageFile(entry?: ManifestEntry) {
  return !!entry?.contentType.startsWith("image/") && entry.contentType !== "image/svg+xml";
}

export function explicitCover(value: unknown, manifest: ManifestEntry[]) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.startsWith("//") || /^[a-z]+:/i.test(value)) invalid("Cover must be a manifest image path.");
  let path: string;
  try {
    path = normalizeSitePath(value.split("/").map(encodeURIComponent).join("/"));
  } catch {
    invalid("Cover must be a manifest image path.");
  }
  if (!imageFile(manifest.find(file => file.path === path))) invalid("Cover must name an image in the manifest.");
  return path;
}

export function openGraphCover(html: ArrayBuffer, manifest: ManifestEntry[]) {
  let raw: string | undefined;
  const parser = new Parser({
    onopentag(tag, attributes) {
      if (tag === "meta" && attributes.property?.toLowerCase() === "og:image" && !raw) raw = attributes.content;
    },
  });
  parser.end(new TextDecoder().decode(html));
  if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw.trim())) return null;
  try {
    const path = normalizeSitePath(new URL(raw, "https://draft.invalid/").pathname);
    return imageFile(manifest.find(file => file.path === path)) ? path : null;
  } catch {
    return null;
  }
}

export function encodeManifestPath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}
