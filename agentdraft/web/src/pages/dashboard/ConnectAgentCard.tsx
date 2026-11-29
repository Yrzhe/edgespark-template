import { Check, Clock, Copy, Eye, EyeOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agentHarnesses } from '../../lib/agent-harnesses'
import { AgentPicker } from './AgentPicker'
import type { ConnectionAttempt } from './agentConnect'
import type { AgentConnection } from './useAgentConnection'

function ConnectionStatus({ attempt, pollError }: { attempt: ConnectionAttempt; pollError: boolean }) {
  const [now, setNow] = useState(Date.now)
  const pending = attempt.status === 'pending'

  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pending])

  if (attempt.status === 'connected') {
    const name = attempt.keyName ?? agentHarnesses.find(agent => agent.id === attempt.agent)?.label
    return <p className="ad-connect-status ad-connect-success" role="status"><Check size={17} />Connected as {name}</p>
  }
  if (attempt.status === 'expired') {
    return <p className="ad-connect-status ad-connect-expired" role="status"><Clock size={16} />Code expired. Copy a new prompt.</p>
  }
  const seconds = Math.max(0, Math.ceil((attempt.expiresAt - now) / 1000))
  const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')

  return <p className="ad-connect-status">
    <Clock size={16} aria-hidden="true" />
    <span role="status">{pollError ? 'Checking your connection…' : 'Waiting for your agent'}
      <span aria-live="off"> · expires in {time}</span>
    </span>
  </p>
}

export function ConnectAgentCard({ connection, sheet = false, manual }: {
  connection: AgentConnection
  sheet?: boolean
  manual?: () => void
}) {
  const [revealedId, setRevealedId] = useState<string | null>(null)
  const attempt = connection.attempt
  const revealed = !!attempt?.prompt && revealedId === attempt.id

  return <section className={`ad-connect-card ${sheet ? 'ad-connect-card-sheet' : ''}`} aria-label="Connect an agent">
    {!sheet && <header><h2>Connect an agent</h2></header>}
    <p>Pick an agent, then paste the setup prompt into a conversation with it.</p>
    <AgentPicker selected={connection.agent} disabled={connection.busy} onChoose={connection.choose} />
    <div className="ad-connect-actions">
      <button type="button" className="ad-button ad-primary" disabled={connection.busy} onClick={() => void connection.copyPrompt()}>
        <Copy size={15} />{connection.busy ? 'Preparing prompt…' : 'Copy setup prompt'}
      </button>
      {manual && <button type="button" className="ad-button" onClick={manual}>New key</button>}
    </div>
    {connection.error && <p role="alert">{connection.error}</p>}
    {connection.copyMessage && attempt?.status === 'pending' && <p className="ad-connect-feedback" role="status">{connection.copyMessage}</p>}
    {attempt && <>
      <div className="ad-connect-preview">
        <div><span>Setup prompt</span>{attempt.prompt && <button type="button" className="ad-button" aria-pressed={revealed} onClick={() => setRevealedId(revealed ? null : attempt.id)}>
          {revealed ? <EyeOff size={15} /> : <Eye size={15} />}{revealed ? 'Hide code' : 'Reveal code'}
        </button>}</div>
        <pre data-setup-code-revealed={revealed}>{revealed ? attempt.prompt : attempt.maskedPrompt}</pre>
      </div>
      <ConnectionStatus key={attempt.id} attempt={attempt} pollError={connection.pollError} />
    </>}
  </section>
}
