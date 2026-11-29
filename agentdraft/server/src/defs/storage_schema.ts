import type { BucketDef } from "@sdk/server-types";

export const draftAssets: BucketDef<"draft-assets"> = {
  bucket_name: "draft-assets",
  description: "Published draft files and pending direct uploads",
};

export const viewerFiles: BucketDef<"viewer-files"> = {
  bucket_name: "viewer-files",
  description: "Attachments accompanying draft records",
};
