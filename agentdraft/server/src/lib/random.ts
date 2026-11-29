const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function randomSlug() {
  let slug = "";
  while (slug.length < 24) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 248) slug += alphabet[byte % alphabet.length];
      if (slug.length === 24) break;
    }
  }
  return slug;
}
