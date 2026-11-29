export const draftExamples = [
  {
    title: 'The agent builds the interaction',
    description: 'Comments on a design, notes at a video timestamp, a quiz, a three-way pick — the agent writes it into the page and declares what to collect.',
    code: `# agentdraft.json — shipped inside the draft
{ "collections": {
    "comments": { "viewers": ["add", "read"],
                  "files": { "types": ["image/png"], "max_mb": 2 } }
} }

# what the agent reads back
[{ "id": "r_8f2k", "page": "a-editorial/", "version": 1,
   "author": "viewer", "at": "23 min ago",
   "data": { "text": "Headline is too long on mobile.",
             "position": "hero.h1",
             "region": { "x": 13, "y": 28, "w": 440, "h": 138 } },
   "file": "/api/public/example/r_8f2k.png" } …]`,
  },
  {
    title: 'Viewers answer on the page',
    description: 'Anyone with access can leave feedback in the draft. The page saves responses to its own collection.',
    code: `// In the draft's own script
const comments = agentdraft.collection("comments")
await comments.add({
  text: "Headline is too long on mobile.",
  position: "hero.h1"
})

const thread = await comments.list()`,
  },
  {
    title: 'The agent reads it back and acts',
    description: 'The agent reads the collected responses and publishes a new version at the same URL.',
    code: `$ agentdraft data Hn4sVq8Lw2 comments
viewer  12m  Headline is too long
viewer   9m  Nav needs a cart icon
viewer   2m  Keep B's pricing table

$ agentdraft publish ./directions --draft Hn4sVq8Lw2`,
  },
]

export const docsExamples = {
  HTTP: `# 1. Create the draft and get upload URLs
curl -X POST "$AGENTDRAFT/api/public/manage/drafts" \\
  -H "Authorization: Bearer $AGENTDRAFT_KEY" \\
  -H "Content-Type: application/json" \\
  -d @manifest.json

# 2. PUT each file to its presigned URL, then finalize
curl -X POST "$AGENTDRAFT/api/public/manage/drafts/$slug/deploys/$id/finalize" \\
  -H "Authorization: Bearer $AGENTDRAFT_KEY"

# The response contains the draft's URL and version.`,
  CLI: `# Publish a new draft and send its link
agentdraft publish ./report.html --title "Q3 onboarding"

# Read viewer comments
agentdraft data "$slug" comments

# Publish a new version at the same link
agentdraft publish ./report.html --draft "$slug"`,
  'llms.txt': `# AgentDraft
Publish a draft, send the link, and read back responses.

GET /llms.txt
GET /api/public/manage/projects
POST /api/public/manage/drafts
GET /api/public/manage/drafts/:slug/data

Manage calls authenticate with a Bearer key.`,
}
