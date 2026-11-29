export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] ?? char));
}

const passwordToggleScript = `const toggle=document.querySelector('.eye'), password=document.getElementById('password');toggle.onclick=()=>{const hidden=password.type==='password';password.type=hidden?'text':'password';toggle.setAttribute('aria-label',hidden?'Hide password':'Show password')}`;
export const passwordToggleHash = "sha256-fsnscQ7UnqCDxO/YjlWTZpU+PX92bFd5cwDIe9geft0=";

const lock = '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 1 1 8 0v4"/></svg>';
const eye = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M2 12s3-6 10-6 10 6 10 6-3 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/></svg>';

export function systemPage(title: string, content: string, variant = "message") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · AgentDraft</title>
<link rel="icon" href="/agentdraft.svg" type="image/svg+xml">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Albert+Sans:wght@400;500;600;700&display=swap">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:flex;flex-direction:column;background:#fff;color:#1e2620;font:15px/1.45 'Albert Sans',sans-serif}
main{width:min(100%,440px);margin:0 auto;padding:19vh 28px 32px;flex:1}main.project{padding-top:58px}
h1{font-size:23px;line-height:1.18;letter-spacing:-.025em;margin:0 0 10px}p{color:#6b726d;margin:0 0 22px}
footer{text-align:center;color:#6b726d;font-size:12px;padding:20px 0 29px}footer span{background:#1e2620;color:white;border-radius:3px;font-size:10px;font-weight:700;padding:1px 3px;margin-right:5px}
.icon{display:grid;place-items:center;background:#f0f1ee;border-radius:10px;width:39px;height:39px;margin-bottom:13px}
.password{position:relative;margin:0 0 10px}input,button{font:inherit;border-radius:8px;width:100%;padding:12px}input{border:1px solid #d9ded8;padding-right:46px}input:focus{outline:1px solid #1e2620}input[aria-invalid=true]{border-color:#b23b3b}
button{background:#a1ffcb;color:#1e2620;border:0;font-weight:700;cursor:pointer}button:disabled,input:disabled{background:#e9ebe6;color:#6b726d;cursor:default}
.eye{position:absolute;right:7px;top:50%;transform:translateY(-50%);background:transparent;color:#5f6662;width:38px;height:38px;padding:8px}
.error{color:#b23b3b;font-size:13px;margin:0 0 12px}.rate{color:#8a5a12}.sr-only{position:absolute;height:1px;width:1px;overflow:hidden;clip-path:inset(50%)}
ul{list-style:none;padding:0;margin:0}li{border-top:1px solid #e9ebe6}li a{display:flex;align-items:center;gap:14px;padding:12px 0;color:inherit;text-decoration:none;font-weight:600}li a:hover{text-decoration:underline}small{display:block;color:#6b726d;font-weight:400}.thumb{flex:0 0 54px;height:54px;background:#e9ebe6;border-radius:8px;object-fit:cover}
</style></head><body><main class="${variant}">${variant === "gate" ? '<div class="icon">' + lock + '</div>' : ''}<h1>${escapeHtml(title)}</h1>${content}</main><footer><span>A</span>AgentDraft</footer></body></html>`;
}

export function gatePage(title: string, action: string, error?: "wrong" | "rate", next = "", remaining = 0) {
  const rate = error === "rate";
  const message = error === "wrong"
    ? '<p class="error" role="alert">That password doesn’t open this draft. ' + remaining + ' tries left.</p>'
    : rate ? '<p class="error rate" role="alert">Too many tries from this network. Try again in ' + Math.ceil(remaining / 60) +
      ' minutes, or ask whoever sent the link for the unlock link.</p>' : "";
  return systemPage(title, `<p>This link is locked. Enter its password, or ask whoever sent the link for the unlock link.</p>
<form method="post" action="${escapeHtml(action)}"><input type="hidden" name="next" value="${escapeHtml(next)}">
<div class="password"><label class="sr-only" for="password">Password</label><input id="password" name="password" type="password" placeholder="Password" maxlength="1024" required autocomplete="current-password" ${rate ? "disabled" : ""} ${error === "wrong" ? 'aria-invalid="true"' : ''}>
<button type="button" class="eye" aria-label="Show password" ${rate ? "disabled" : ""}>${eye}</button></div>
${message}<button ${rate ? "disabled" : ""}>${rate ? "Try again later" : "Open draft"}</button></form>
<script>${passwordToggleScript}</script>`, "gate");
}
