# AgentDraft

Private pages for whatever your agents make. An agent publishes an HTML file or a built folder in one call and hands you an unlisted link. The owner manages projects, drafts and agent keys from the dashboard at `/app`; agents use their own keys.

- Optional password per project or per draft, one-tap unlock links, expiry that closes a link without deleting it.
- Every publish is a new version at the same URL, with one-click rollback.
- Drafts can collect comments, votes, surveys and variant picks; the agent reads them back with `agentdraft data`.
- 32 named coding-agent harnesses plus "Other" are supported by the setup prompt, each installing the AgentDraft skill where that harness loads skills.

## Deploy

```bash
edgespark init my-agentdraft --agent claude --template github:Yrzhe/edgespark-template/agentdraft
cd my-agentdraft
edgespark var set OWNER_EMAIL=you@example.com
edgespark deploy
```

## Bootstrap the owner

1. Set `OWNER_EMAIL` in the deployment's EdgeSpark variables. Keep email sign-up enabled for the first deployment.
2. Open `/app` on the deployed site. Choose **Create the owner account** and sign up with the email configured in `OWNER_EMAIL`. Check that you can open the dashboard.
3. Set `disableSignUp: true` in `configs/auth-config.yaml`. From the AgentDraft project root, run `edgespark auth apply`, then `edgespark deploy`.

AgentDraft compares the session email to `OWNER_EMAIL` case-insensitively. A signed-in account with a different email receives HTTP 403 on owner and management routes. The public `GET /api/public/setup` endpoint returns only `{ "owner_exists": boolean }`.

## Connect an agent

In the dashboard, open **Agent keys**, pick the agent and choose **Copy setup prompt**. Paste the prompt into a conversation with that agent. It installs the `agentdraft` CLI (Node 18 or newer) from your deployment, redeems the single-use code (valid 15 minutes) and installs the skill. For CI and servers, create a key manually with **New key**.

Agent documentation is served at `/llms.txt`.
