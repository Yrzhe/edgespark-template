import { agentHarnesses } from '../../lib/agent-harnesses'
import type { SetupAgent } from '../../lib/agent-harnesses'

export type ConnectStatus = 'pending' | 'connected' | 'expired'

export interface ConnectCode {
  id: string
  code: string
  expires_at: number
  prompt: string
}

export interface ConnectStatusResponse {
  status: ConnectStatus
  key_name?: string
}

export interface ConnectionAttempt {
  id: string
  agent: SetupAgent
  status: ConnectStatus
  expiresAt: number
  maskedPrompt: string
  prompt?: string
  keyName?: string
}

const agentPreference = 'agentdraft.last-setup-agent'

export function preferredAgent(): SetupAgent {
  try {
    const saved = localStorage.getItem(agentPreference)
    return agentHarnesses.find(agent => agent.id === saved)?.id ?? 'claude-code'
  } catch {
    return 'claude-code'
  }
}

export function rememberAgent(agent: SetupAgent) {
  try { localStorage.setItem(agentPreference, agent) } catch { /* Preference storage may be disabled. */ }
}

export function maskSetupCode(prompt: string, code: string) {
  const masked = code.split('-').map((group, index) => index === 0 ? group : '•'.repeat(group.length)).join('-')
  return prompt.split(code).join(masked)
}
