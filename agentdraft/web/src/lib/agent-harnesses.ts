// The first six are dashboard shortcuts. The landing keeps this order for harnesses with logos.
export const agentHarnesses = [
  { id: 'claude-code', label: 'Claude Code', asset: 'claudecode.svg' },
  { id: 'codex', label: 'Codex', asset: 'codex.svg' },
  { id: 'antigravity', label: 'Antigravity', asset: 'antigravity.svg' },
  { id: 'cursor', label: 'Cursor', asset: 'cursor.svg' },
  { id: 'openclaw', label: 'OpenClaw', asset: 'openclaw-color.svg' },
  { id: 'opencode', label: 'OpenCode', asset: 'opencode.svg' },
  { id: 'amp', label: 'Amp', asset: 'amp.svg' },
  { id: 'deepseek', label: 'DeepSeek Harness', asset: 'deepseek-color.svg' },
  { id: 'workbuddy', label: 'WorkBuddy', asset: 'workbuddy-color.svg' },
  { id: 'auggie', label: 'Auggie CLI', asset: null },
  { id: 'cline', label: 'Cline', asset: 'cline.svg' },
  { id: 'codebuddy', label: 'CodeBuddy Code', asset: 'codebuddy-color.svg' },
  { id: 'continue', label: 'Continue', asset: null },
  { id: 'crush', label: 'Crush', asset: null },
  { id: 'devin', label: 'Devin', asset: 'devin-color.svg' },
  { id: 'droid', label: 'Droid CLI', asset: null },
  { id: 'copilot', label: 'GitHub Copilot', asset: 'githubcopilot.svg' },
  { id: 'gitlab-duo', label: 'GitLab Duo CLI', asset: null },
  { id: 'goose', label: 'goose', asset: 'goose.svg' },
  { id: 'hermes-agent', label: 'Hermes Agent', asset: 'hermesagent.svg' },
  { id: 'junie', label: 'Junie', asset: 'junie-color.svg' },
  { id: 'kilo-code', label: 'Kilo Code', asset: 'kilocode.svg' },
  { id: 'kimi-code', label: 'Kimi Code CLI', asset: 'kimi-color.svg' },
  { id: 'kiro', label: 'Kiro', asset: 'kiro-color.svg' },
  { id: 'openhands', label: 'OpenHands', asset: 'openhands-color.svg' },
  { id: 'pi', label: 'Pi', asset: 'pi.svg' },
  { id: 'qwen-code', label: 'Qwen Code', asset: 'qwen-color.svg' },
  { id: 'rovo-dev', label: 'Rovo Dev', asset: null },
  { id: 'trae', label: 'TRAE', asset: 'trae-color.svg' },
  { id: 'trae-cn', label: 'TRAE 中国版', asset: 'trae-color.svg' },
  { id: 'warp', label: 'Warp', asset: null },
  { id: 'zed', label: 'Zed', asset: null },
  { id: 'other', label: 'Other', asset: null },
] as const

export type AgentHarness = typeof agentHarnesses[number]
export type SetupAgent = AgentHarness['id']

export const agentLogoPath = (asset: string) => `/agentdraft-art/agents/${asset}`
