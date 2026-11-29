import { useEffect, useRef, useState } from 'react'
import type { SetupAgent } from '../../lib/agent-harnesses'
import { manage, readOwner, writeOwner } from './api'
import { maskSetupCode, preferredAgent, rememberAgent } from './agentConnect'
import type { ConnectCode, ConnectionAttempt, ConnectStatusResponse } from './agentConnect'

export function useAgentConnection(onConnected: () => void) {
  const [agent, setAgent] = useState<SetupAgent>(preferredAgent)
  const [attempt, setAttempt] = useState<ConnectionAttempt>()
  const [busy, setBusy] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')
  const [error, setError] = useState('')
  const [pollError, setPollError] = useState(false)
  const issuing = useRef(false)
  const pollingId = attempt?.status === 'pending' ? attempt.id : null

  useEffect(() => {
    if (!pollingId) return
    const controller = new AbortController()
    let next: number | undefined

    async function poll(id: string) {
      try {
        const response = await readOwner<ConnectStatusResponse>(manage.connectCode(id), controller.signal)
        if (controller.signal.aborted) return
        setPollError(false)
        if (response.status === 'connected' || response.status === 'expired') {
          setAttempt(current => current?.id === id
            ? { ...current, status: response.status, keyName: response.key_name, prompt: undefined }
            : current)
          if (response.status === 'connected') onConnected()
          return
        }
      } catch {
        if (controller.signal.aborted) return
        setPollError(true)
      }
      next = window.setTimeout(() => void poll(id), 2000)
    }

    next = window.setTimeout(() => void poll(pollingId), 2000)
    return () => {
      controller.abort()
      window.clearTimeout(next)
    }
  }, [onConnected, pollingId])

  function choose(next: SetupAgent) {
    setAgent(next)
    rememberAgent(next)
  }

  async function copyPrompt() {
    if (issuing.current) return
    issuing.current = true
    setBusy(true)
    setError('')
    setCopyMessage('')
    try {
      const issued = await writeOwner<ConnectCode>(manage.connectCodes, 'POST', { agent })
      const expiresAt = issued.expires_at
      if (!issued.id || !/^[0-9A-Z]{4}(?:-[0-9A-Z]{4}){2}$/.test(issued.code) || !issued.prompt?.includes(issued.code) || !Number.isFinite(expiresAt)) {
        throw new Error('The setup prompt response was incomplete.')
      }
      const { prompt } = issued
      setPollError(false)
      setAttempt({ id: issued.id, agent, status: 'pending', expiresAt, maskedPrompt: maskSetupCode(prompt, issued.code), prompt })
      try {
        await navigator.clipboard.writeText(prompt)
        setCopyMessage('Setup prompt copied.')
      } catch {
        setCopyMessage('Clipboard unavailable. Reveal the code to select and copy the prompt.')
      }
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      issuing.current = false
      setBusy(false)
    }
  }

  return { agent, attempt, busy, choose, copyPrompt, copyMessage, error, pollError }
}

export type AgentConnection = ReturnType<typeof useAgentConnection>
