import { appSecret, isLocalDevelopment } from "./config";
import { signMgmtToken, verifyMgmtToken } from "./mgmtToken";

export async function localMediaToken(key: string) {
  if (!isLocalDevelopment()) return null;
  const secret = appSecret("DRAFTS_LINK_SECRET");
  return secret ? await signMgmtToken({ email: key }, secret, 3600) : null;
}

export async function localMediaTokenValid(key: string, token: string) {
  if (!isLocalDevelopment()) return false;
  const result = await verifyMgmtToken(token, appSecret("DRAFTS_LINK_SECRET"));
  return result.ok && result.payload.email === key;
}

export function localMediaResponse(body: ArrayBuffer, contentType: string, headers: Headers, range: string | null, corsOrigin: string) {
  headers.set("Content-Type", contentType);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Length", String(body.byteLength));
  if (!range) {
    headers.set("Access-Control-Allow-Origin", corsOrigin);
    return new Response(body, { headers });
  }
  const values = range.match(/^bytes=(\d*)-(\d*)$/);
  const size = body.byteLength;
  const start = values?.[1] ? Number(values[1]) : Math.max(0, size - Number(values?.[2]));
  const end = values?.[1] && values[2] ? Math.min(size - 1, Number(values[2])) : size - 1;
  if (!values || !size || start >= size || start > end) {
    headers.delete("Content-Length");
    headers.set("Content-Range", "bytes */" + size);
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}
