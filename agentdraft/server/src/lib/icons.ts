import tags from "lucide-static/tags.json";
import { invalid } from "./http";

type IconMode = "match" | "random" | "manual";

const icons = new Set(Object.keys(tags));
const metadata = Object.entries(tags);
const palette = ["#A1FFCB", "#F6D9C2", "#2B2F2C", "#D9E0F7", "#F1E4BC", "#F0CFCF", "#D3E6EE", "#E6D9F2"];
const neutral = [
  "archive", "arrow-up-right", "asterisk", "atom", "award", "binoculars", "book-open-text", "bookmark",
  "box", "boxes", "braces", "brush", "camera", "chart-line", "circle-dot", "clapperboard", "clipboard",
  "cloud", "code", "compass", "cpu", "drafting-compass", "file-text", "flag", "flower", "folder",
  "frame", "gallery-horizontal", "gem", "globe", "grid-2x2", "image", "inbox", "layers", "leaf",
  "lightbulb", "link", "list", "map", "message-circle", "mic", "mountain", "music", "notebook",
  "orbit", "package", "palette", "pencil", "pin", "puzzle", "radio", "rocket", "shapes", "sparkles",
  "sprout", "star", "target", "terminal", "timer", "triangle", "wand-sparkles", "zap",
].filter(icon => icons.has(icon));
const preferred: Readonly<Record<string, string>> = {
  brand: "palette", docs: "book-open-text", growth: "sprout", video: "clapperboard", mobile: "smartphone",
};

function words(value: string) {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function score(query: string, icon: string, iconTags: string[], titleSearch: boolean) {
  const tokens = words(query);
  const names = icon.split("-");
  let weight = icon === query ? 160 : 0;
  for (const token of tokens) {
    if (titleSearch && preferred[token] === icon) weight += 100;
    if (names.includes(token)) weight += 12;
    if (icon.startsWith(token)) weight += 5;
    const tag = iconTags.indexOf(token);
    if (tag >= 0) weight += 7 - Math.min(tag / 10, 6);
  }
  return weight;
}

function matches(query: string, titleSearch = false) {
  return metadata.map(([icon, iconTags]) => ({ icon, score: score(query, icon, iconTags, titleSearch) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.icon.localeCompare(b.icon))
    .map(entry => entry.icon);
}

function seed(value: string) {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export function iconSelection(id: string, title: string, mode: Exclude<IconMode, "manual">, offset = 0) {
  const hash = seed(id);
  return {
    icon: (mode === "match" ? matches(title, true)[0] : undefined) ?? neutral[(hash + offset) % neutral.length],
    tint: palette[(seed(id + ":tint") + offset) % palette.length],
    iconMode: mode,
  };
}

export function iconPicker(q: string, title: string) {
  return {
    icons: (q ? matches(q.toLowerCase()) : [...icons].sort()).slice(0, 100),
    suggestions: title ? matches(title, true).slice(0, 12) : [],
  };
}

export function updatedIcon(
  project: { id: string; title: string; icon: string; tint: string; iconMode: IconMode },
  body: Record<string, unknown>,
  title: string,
) {
  const mode = body.icon_mode;
  if (mode !== undefined && mode !== "match" && mode !== "random" && mode !== "manual") invalid("Unknown icon mode.");
  const icon = body.icon;
  if (icon !== undefined && (typeof icon !== "string" || !icons.has(icon))) invalid("Choose a Lucide icon.");
  const tint = body.tint;
  if (tint !== undefined && (typeof tint !== "string" || !/^#[0-9a-f]{6}$/i.test(tint))) invalid("tint must be a hex color.");
  if (mode === "match" || mode === "random" || (mode === undefined && icon === undefined && project.iconMode === "match" && project.title !== title)) {
    const next = iconSelection(project.id, title, mode ?? "match");
    const index = neutral.indexOf(project.icon);
    const picked = mode === "random" && index !== -1 && (project.iconMode === "random" || next.icon === project.icon)
      ? { ...next, icon: neutral[(index + 1 + seed(project.id) % (neutral.length - 1)) % neutral.length] }
      : next;
    return { ...picked, tint: (tint as string | undefined) ?? (mode === undefined ? project.tint : picked.tint) };
  }
  return { icon: icon ?? project.icon, tint: tint ?? project.tint, iconMode: mode ?? (icon ? "manual" : project.iconMode) };
}
