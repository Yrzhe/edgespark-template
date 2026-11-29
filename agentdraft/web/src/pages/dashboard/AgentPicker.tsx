import { Check, ChevronDown, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { agentHarnesses, agentLogoPath } from '../../lib/agent-harnesses'
import type { AgentHarness, SetupAgent } from '../../lib/agent-harnesses'

const topHarnesses = agentHarnesses.slice(0, 6)

function HarnessMark({ harness }: { harness: AgentHarness }) {
  return harness.asset
    ? <img className="ad-agent-logo" src={agentLogoPath(harness.asset)} alt="" width={17} height={17} />
    : <span className="ad-agent-letter" aria-hidden="true">{harness.label[0].toUpperCase()}</span>
}

export function AgentPicker({ selected, disabled, onChoose }: {
  selected: SetupAgent; disabled: boolean; onChoose: (agent: SetupAgent) => void
}) {
  const panelId = useId()
  const listId = `${panelId}-results`
  const more = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const selectedHarness = agentHarnesses.find(harness => harness.id === selected)
  const chips = selectedHarness && !topHarnesses.includes(selectedHarness) ? [...topHarnesses, selectedHarness] : topHarnesses
  const results = agentHarnesses.filter(harness => harness.label.toLowerCase().includes(query.trim().toLowerCase()))
  const active = results[activeIndex]
  const activeId = open && active ? `${listId}-${active.id}` : undefined

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  function closeSearch() {
    setOpen(false)
    more.current?.focus()
  }

  function chooseResult(agent: SetupAgent) {
    if (disabled) return
    onChoose(agent)
    closeSearch()
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex(index => (index + step + results.length) % results.length)
    }
    if (event.key === 'Enter' && active) {
      event.preventDefault()
      chooseResult(active.id)
    }
  }

  return <div className="ad-agent-picker" role="group" aria-label="Choose an agent" onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeSearch()
    }
  }}>
    <div className="ad-agent-chips">
      {chips.map(harness => <button type="button" key={harness.id} aria-pressed={harness.id === selected} disabled={disabled} onClick={() => {
        onChoose(harness.id)
        setOpen(false)
      }}><HarnessMark harness={harness} />{harness.label}</button>)}
      <button ref={more} type="button" className="ad-agent-more" aria-expanded={open} aria-controls={open ? panelId : undefined} disabled={disabled} onClick={() => {
        setQuery('')
        setActiveIndex(0)
        setOpen(!open)
      }}>More agents<ChevronDown size={14} aria-hidden="true" /></button>
    </div>
    {open && <div className="ad-agent-search" id={panelId}>
      <div className="ad-agent-query">
        <Search size={16} aria-hidden="true" />
        <input autoFocus role="combobox" type="text" aria-label="Search agents" aria-expanded="true" aria-autocomplete="list" aria-controls={listId} aria-activedescendant={activeId} autoComplete="off" placeholder="Search agents" disabled={disabled} value={query} onChange={event => {
          setQuery(event.target.value)
          setActiveIndex(0)
        }} onKeyDown={handleSearchKey} />
      </div>
      <ul className="ad-agent-results" id={listId} role="listbox" aria-label="Agents" aria-disabled={disabled || undefined}>
        {results.map(harness => <li className="ad-agent-result" key={harness.id} id={`${listId}-${harness.id}`} role="option" aria-selected={selected === harness.id} data-active={active === harness} onMouseDown={event => event.preventDefault()} onClick={() => chooseResult(harness.id)}>
          <HarnessMark harness={harness} />{harness.label}{selected === harness.id && <Check size={15} className="ad-agent-result-check" aria-hidden="true" />}
        </li>)}
      </ul>
      {results.length === 0 && <p className="ad-agent-empty" role="status">No agents found.</p>}
    </div>}
  </div>
}
