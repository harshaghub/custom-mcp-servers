# custom-atlassian-mcp

Connect GitHub Copilot (and any MCP-compatible AI agent) directly to **Jira and Confluence** on your Atlassian cloud instance — with **zero plaintext credentials**.

Your API token is stored once in your OS keychain and loaded automatically every time. Nothing sensitive ever lives in a config file or environment variable.

---

## How It Works

```
First time only:
  You → npm run setup
        → prompts for Atlassian base URL, email, API token
        → validates against Atlassian
        → saves securely to OS Keychain

Every subsequent start:
  MCP Server → reads from OS Keychain → connects automatically
```

| Platform | Credential Storage |
|----------|--------------------|
| macOS    | Keychain Access    |
| Windows  | Credential Vault   |
| Linux    | libsecret / GNOME Keyring (or encrypted file fallback) |

---

## Prerequisites

### 1. Node.js >= 18

Check if already installed:
```bash
node --version   # must show v18.x or higher
npm --version    # must show 8.x or higher
```

If not installed:

**macOS**
```bash
# Option A — Homebrew (recommended)
brew install node

# Option B — Download installer
# https://nodejs.org/en/download
```

**Windows**
```
Download and run the installer from: https://nodejs.org/en/download
Choose "LTS" version. Restart your terminal after install.
```

**Linux**
```bash
# Ubuntu / Debian
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# RHEL / Fedora
curl -fsSL https://rpm.nodesource.com/setup_20.x | sudo bash -
sudo yum install -y nodejs
```

---

### 2. VS Code with GitHub Copilot Chat

- Download VS Code: https://code.visualstudio.com/download
- Install the **GitHub Copilot Chat** extension inside VS Code:
  `Cmd+Shift+X` → search `GitHub Copilot Chat` → Install
- Sign in with your GitHub account when prompted

---

### 3. Atlassian API Token

1. Go to: https://id.atlassian.com/manage-profile/security/api-tokens
2. Click **Create API token**
3. Give it a label (e.g. `vscode-mcp`)
4. Copy the token — you will paste it during `npm run setup`

> **Keep this token private** — treat it like a password. Never paste it into a file or share it.

---

## Installation

### Step 1 — Clone the repo

**macOS / Linux**
```bash
# Clone into a tools folder (or wherever you prefer)
git clone https://github.com/YOUR_USERNAME/custom-atlassian-mcp.git ~/tools/custom-atlassian-mcp
cd ~/tools/custom-atlassian-mcp
```

**Windows (PowerShell)**
```powershell
git clone https://github.com/YOUR_USERNAME/custom-atlassian-mcp.git C:\tools\custom-atlassian-mcp
cd C:\tools\custom-atlassian-mcp
```

> If you don't have `git`, download it from: https://git-scm.com/downloads

---

### Step 2 — Install dependencies

**Linux only** — install libsecret first (needed for keychain access):
```bash
sudo apt-get install libsecret-1-dev   # Debian/Ubuntu
sudo yum install libsecret-devel       # RHEL/Fedora
```

Then install Node.js dependencies and build on all platforms:
```bash
npm install      # downloads dependencies into node_modules/
npm run build    # compiles TypeScript → build/
```

Expected output:
```
added 94 packages, and audited 95 packages

> custom-atlassian-mcp@1.0.0 build
> tsc && chmod 755 build/index.js build/setup.js
```

> If you see errors, check that `node --version` is >= 18.

---

### Step 3 — Save your credentials

```bash
npm run setup
```

You will see an interactive prompt:

```
╔══════════════════════════════════════════════╗
║    custom-atlassian-mcp Server — Setup       ║
╚══════════════════════════════════════════════╝

Keychain backend: macOS Keychain Access

Generate an API token at: https://id.atlassian.com/manage-profile/security/api-tokens

Atlassian base URL [https://yourorg.atlassian.net]: 
Atlassian email: you@yourorg.com
API token (input hidden): ************

🔍 Testing connection...
✅ Connected as: Your Name

🔐 Credentials saved to OS keychain!
```

Your credentials are now stored securely — you will never need to enter them again.

---

### Step 4 — Configure VS Code

Open the VS Code **global MCP config** file:

| Platform | File path |
|----------|-----------|
| macOS    | `~/Library/Application Support/Code/User/mcp.json` |
| Windows  | `%APPDATA%\Code\User\mcp.json` |
| Linux    | `~/.config/Code/User/mcp.json` |

Add the `custom-atlassian-mcp` entry inside the `servers` object:

```jsonc
{
  "servers": {
    "custom-atlassian-mcp": {
      "type": "stdio",
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/custom-atlassian-mcp/build/index.js"
      ]
    }
  }
}
```

Replace `/ABSOLUTE/PATH/TO/` with your actual clone path. Examples:

| Platform | Example path |
|----------|--------------|
| macOS    | `/Users/yourname/tools/custom-atlassian-mcp/build/index.js` |
| Windows  | `C:\\tools\\custom-atlassian-mcp\\build\\index.js` |
| Linux    | `/home/yourname/tools/custom-atlassian-mcp/build/index.js` |

> **Tip:** Run `pwd` inside the `custom-atlassian-mcp` folder to get the absolute path, then append `/build/index.js`.

```bash
cd ~/tools/custom-atlassian-mcp && echo "$(pwd)/build/index.js"
# → /Users/yourname/tools/custom-atlassian-mcp/build/index.js
```

### Step 5 — Reload VS Code

Press `Cmd+Shift+P` (macOS) or `Ctrl+Shift+P` (Windows/Linux) and run:

```
Developer: Reload Window
```

Then open **Agent Customizations → MCP Servers** and confirm `custom-atlassian-mcp` shows as **Running**.

If it shows **Error**, see the [Troubleshooting](#troubleshooting) section below.

---

## Available Tools

Once running, GitHub Copilot can use these tools automatically when you ask it Jira or Confluence questions.

### Credential Management

| Tool | Description |
|------|-------------|
| `setup_credentials` | Save Atlassian credentials to keychain (called by `npm run setup`) |
| `clear_credentials` | Remove saved credentials from keychain |
| `verify_connection` | Test that credentials are valid and connection works |

### Jira

| Tool | Description |
|------|-------------|
| `jira_get_issue` | Get full details of a Jira issue by key (e.g. `MIST-1234`) |
| `jira_search_issues` | Search issues using JQL (e.g. `project=MIST AND status=Open`) |
| `jira_create_issue` | Create a new issue (Task, Bug, Story, Sub-task, etc.) |
| `jira_update_issue` | Update summary, description, priority, labels or assignee |
| `jira_add_comment` | Add a comment to an issue |
| `jira_get_transitions` | List available workflow transitions for an issue |
| `jira_transition_issue` | Move an issue to a new workflow state |
| `jira_list_projects` | List all accessible Jira projects |

### Confluence

| Tool | Description |
|------|-------------|
| `confluence_get_page` | Fetch a page by ID and return its content as readable text |
| `confluence_get_page_by_title` | Find and read a page by space key and title |
| `confluence_search` | Search pages using CQL (e.g. `space=CO AND title~"flink"`) |

---

## Example Usage in Copilot Chat

Once the server is running, just ask naturally:

```
"Create a Jira task in MIST project: Fix cassandra backpressure in marvis-anomaly view"

"Get me the details of MIST-190145"

"Search Confluence space CO for pages about Flink parallelism"

"Add a comment to MIST-12345: Resolved after increasing cassandra parallelism to 32"

"Move MIST-12345 to In Progress"
```

---

## Updating Credentials

If your API token expires or you need to update credentials, run setup again:

```bash
npm run setup
```

Or ask Copilot:
> *"Update my Atlassian MCP credentials"* — it will call `setup_credentials`.

---

## Troubleshooting

### Server shows "Error" in VS Code

1. Check Node.js is installed: `node --version` (must be >= 18)
2. Check the build exists: `ls build/index.js`
3. Re-run setup: `npm run setup`
4. Reload VS Code: `Cmd+Shift+P` → "Developer: Reload Window"

### "No credentials found" error

Run `npm run setup` to save credentials to the keychain.

### "401 Unauthorized" error

Your API token may have expired. Generate a new one at:
https://id.atlassian.com/manage-profile/security/api-tokens

Then run `npm run setup` again.

### Linux: credentials not saving

Install libsecret:
```bash
sudo apt-get install libsecret-1-dev   # Debian/Ubuntu
sudo yum install libsecret-devel       # RHEL/Fedora
```
If libsecret is unavailable, credentials fall back to an AES-256-GCM encrypted file at `~/.custom-atlassian-mcp-credentials`.

---

## Project Structure

```
custom-atlassian-mcp/
├── index.ts              # MCP server — all Jira + Confluence tools
├── keychain.ts           # OS keychain abstraction (macOS / Windows / Linux)
├── setup.ts              # Interactive CLI setup wizard
├── package.json          # Project config and scripts
├── package-lock.json     # Locked dependency versions (commit this)
├── tsconfig.json         # TypeScript compiler config
├── .gitignore            # Excludes node_modules/, build/
└── .vscode/
    └── mcp.json.template # VS Code MCP config template
```

---

## Creating a New MCP Server for a Different App

This repo is a reusable template. To build an MCP server for a different app:

### Step 1 — Copy the folder

```bash
cp -r /path/to/custom-atlassian-mcp /path/to/custom-<appname>-mcp
cd /path/to/custom-<appname>-mcp
```

### Step 2 — Rename all references

```bash
sed -i '' 's/custom-atlassian-mcp/custom-<appname>-mcp/g' \
  package.json keychain.ts index.ts setup.ts .gitignore .vscode/mcp.json.template README.md
```

### Step 3 — Rewrite `index.ts`

`index.ts` is the **only file you need to rewrite** — it defines what tools the AI can call. Everything else (`keychain.ts`, `setup.ts`, `package.json`, `tsconfig.json`) works unchanged.

Each tool follows this pattern:

```typescript
server.registerTool("my_tool_name", {
  title: "Human readable title",
  description: "What this tool does — Copilot uses this to decide when to call it",
  inputSchema: z.object({
    param1: z.string().describe("What this param is"),
  }),
}, async ({ param1 }) => {
  const data = await myFetch(creds, `/api/endpoint`, { params: { q: param1 } });
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
});
```

| File | Action needed |
|------|--------------|
| `index.ts` | ✅ Rewrite with your app's tools and API calls |
| `keychain.ts` | ❌ Copy as-is — works for any app |
| `setup.ts` | ❌ Copy as-is — prompts for URL/email/token |
| `package.json` | ❌ Name already updated by `sed` in Step 2 |
| `tsconfig.json` | ❌ Copy as-is |

### Step 4 — Install, build and setup

```bash
rm -rf node_modules && npm install && npm run build
npm run setup
```

### Step 5 — Register in VS Code

Add to `~/Library/Application Support/Code/User/mcp.json` (macOS) or `%APPDATA%\Code\User\mcp.json` (Windows):

```jsonc
"custom-<appname>-mcp": {
  "type": "stdio",
  "command": "node",
  "args": ["/absolute/path/to/custom-<appname>-mcp/build/index.js"]
}
```

Then reload VS Code: `Cmd+Shift+P` → **Developer: Reload Window**.

---

## Security Notes

- API tokens are stored in your OS keychain — **never in files, env vars, or git**
- All API calls include an `X-FROM: custom-atlassian-mcp` header for audit tracing
- The `.gitignore` excludes `node_modules/`, `build/`, and any credential fallback files (`~/.custom-atlassian-mcp-credentials`)
- Token input in the setup CLI is hidden (shows `*` characters)
