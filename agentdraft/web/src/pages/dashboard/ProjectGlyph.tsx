import sprite from 'lucide-static/sprite.svg?url'
import { Folder } from 'lucide-react'

export default function ProjectGlyph({ name }: { name: string }) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return <Folder size={18} />
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><use href={`${sprite}#${name}`} /></svg>
}
