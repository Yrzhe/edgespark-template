import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { base, finish, manage, request, startDeploy, upload } from '../s1.mjs'

export async function readFixture() {
  const local = ['localhost', '127.0.0.1'].includes(new URL(base).hostname)
  assert.ok(local || process.env.AGENTDRAFT_E2E_ALLOW_REMOTE === '1', 'Set AGENTDRAFT_E2E_ALLOW_REMOTE=1 to run mutating walkthroughs against an explicitly selected deployment')
  const path = process.env.AGENTDRAFT_E2E_FIXTURE ?? new URL('../fixture.local.json', import.meta.url)
  return JSON.parse(await readFile(path, 'utf8'))
}

export function fixtureRun(credentials) {
  const drafts = new Set()
  const projects = new Set()

  return {
    trackProject(slug) { projects.add(slug) },
    async publish(fields, files, slug, key = credentials.agentKey) {
      const deployment = await startDeploy(key, fields, files, slug)
      drafts.add(deployment.slug)
      await upload(deployment, files)
      return { ...deployment, ...await finish(key, deployment) }
    },
    async cleanData() {
      const failures = []
      let deleted = 0
      for (const slug of drafts) {
        const path = manage + '/drafts/' + slug
        try {
          // The walkthrough may already have tested deleting this resource in the UI.
          const current = await fetch(new URL(path, base), { headers: { Authorization: 'Bearer ' + credentials.agentKey } })
          if (current.status !== 404) await request(path, { method: 'DELETE', key: credentials.agentKey })
          await request(path, { status: 404, key: credentials.agentKey })
          deleted += 1
        } catch (error) { failures.push(error) }
      }
      for (const slug of projects) {
        const path = manage + '/projects/' + slug
        try {
          const current = await fetch(new URL(path + '/drafts', base), { headers: { Authorization: 'Bearer ' + credentials.agentKey } })
          if (current.status !== 404) await request(path, { method: 'DELETE', key: credentials.agentKey })
          await request(path + '/drafts', { status: 404, key: credentials.agentKey })
          deleted += 1
        } catch (error) { failures.push(error) }
      }
      if (failures.length) throw new Error(failures.map(error => error.message).join('\n'))
      return deleted
    },
  }
}

export async function revokeTestKey(page, name) {
  if (!new URL(page.url()).pathname.startsWith('/app')) await page.goto(base + '/app')
  const result = await page.evaluate(async name => {
    const root = '/api/public/manage/keys'
    const list = async () => {
      const response = await fetch(root)
      if (!response.ok) throw new Error('Cleanup key list failed with status ' + response.status)
      return (await response.json()).keys
    }
    const keys = (await list()).filter(key => key.name === name && key.revokedAt === null)
    if (keys.length > 0) {
      const response = await fetch('/api/me/token')
      if (!response.ok) throw new Error('Cleanup token request failed with status ' + response.status)
      const { token } = await response.json()
      for (const key of keys) {
        const deleted = await fetch(root + '/' + encodeURIComponent(key.id), { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } })
        if (!deleted.ok) throw new Error('Cleanup key revoke failed with status ' + deleted.status)
      }
    }
    return (await list()).filter(key => key.name === name && key.revokedAt === null).length
  }, name)
  assert.equal(result, 0, 'No active test key remains')
}
