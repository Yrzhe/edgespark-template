export const agentdraftClient = `(() => {
  const here = new URL(location.href);
  const script = new URL(document.currentScript.src);
  const route = here.pathname.match(/^\\/api\\/public\\/d\\/[A-Za-z0-9]+(?:\\/~c\\/[^/]+)?\\//);
  function collection(name) {
    if (!route || here.origin !== script.origin || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
      throw new Error("Open an AgentDraft page before using a collection.");
    }
    const endpoint = route[0] + "_data/" + name;
    async function call(path, body) {
      const response = await fetch(new URL(path, here.origin), body === undefined
        ? { credentials: "omit" }
        : { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error?.message ?? "AgentDraft request failed (" + response.status + ").");
      }
      return await response.json();
    }
    return {
      async add(data, options = {}) {
        let file_id;
        if (options.file) {
          const uploaded = await fetch(new URL(endpoint + "/upload", here.origin), {
            method: "POST", credentials: "omit",
            headers: { "Content-Type": options.file.type, "X-AgentDraft-File-Size": String(options.file.size) },
            body: options.file,
          });
          if (!uploaded.ok) {
            const error = await uploaded.json().catch(() => null);
            throw new Error(error?.error?.message ?? "Attachment upload failed (" + uploaded.status + ").");
          }
          file_id = (await uploaded.json()).file_id;
        }
        return await call(endpoint, { data, page: options.page ?? here.pathname.slice(route[0].length - 1), file_id });
      },
      async list() {
        return (await call(endpoint)).records;
      },
    };
  }
  Object.defineProperty(window, "agentdraft", { value: { collection } });
})();`;
