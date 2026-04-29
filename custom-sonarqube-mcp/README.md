# SonarQube MCP Server v2 — Keychain Edition

Connects AI agents to SonarQube with **zero plaintext credentials**. Token is stored once in your OS keychain and loaded automatically on every start.

---

## How Credential Storage Works

```
First time only:
  You → npm run setup (or agent calls setup_credentials tool)
        → prompts for URL + token
        → validates against SonarQube
        → saves to OS Keychain

Every subsequent start:
  MCP Server → reads from OS Keychain → connects automatically
  (no env variables, no mcp.json secrets)
```

| Platform | Storage Backend |
|----------|----------------|
| macOS | Keychain Access |
| Windows | Credential Vault |
| Linux | libsecret / GNOME Keyring |

---

## Setup

### 1. Install dependencies

```bash
# Linux only — install libsecret first
sudo apt-get install libsecret-1-dev   # Debian/Ubuntu
sudo yum install libsecret-devel       # RHEL/Fedora

# All platforms
npm install && npm run build
```

### 2. Store credentials (choose one method)

**Option A — CLI setup (recommended for first-time)**
```bash
npm run setup
```
This will prompt you interactively:
```
╔══════════════════════════════════════════════╗
║       SonarQube MCP — First-time Setup       ║
╚══════════════════════════════════════════════╝

SonarQube URL (e.g. http://localhost:9000): http://mysonar:9000

Authentication method:
  1) API Token  (recommended)
  2) Username / Password
Choose (1 or 2): 1

Paste your SonarQube token: ************
  Testing connection…
  ✅  Connected! SonarQube 10.4.1 — status: UP
  Saving to OS keychain…

✅  Setup complete!
```

**Option B — Ask your agent**

Just say to your agent:
> *"Set up SonarQube MCP credentials. The URL is http://mysonar:9000 and my token is squ_xxxx"*

The agent will call `setup_credentials`, validate, and save to keychain automatically.

### 3. Configure VS Code

Edit `.vscode/mcp.json` — only the path needed, **no token**:

```jsonc
{
  "servers": {
    "sonarqube": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/sonarqube-mcp/build/index.js"]
    }
  }
}
```

### 4. Reload VS Code window

`Ctrl+Shift+P` → Developer: Reload Window

---

## Available Tools

| Tool | Description |
|------|-------------|
| `setup_credentials` | Saves URL + token to OS keychain (call once) |
| `clear_credentials` | Removes credentials from keychain |
| `verify_connection` | Tests live connectivity |
| `list_projects` | Lists all SonarQube projects |
| `get_vulnerabilities` | Vulnerabilities by project/severity/status |
| `get_vulnerability_detail` | Full detail + remediation for one issue |
| `get_security_hotspots` | Security hotspots needing review |
| `get_project_metrics` | Security rating + metrics summary |

---

## Credential Resolution Order

The MCP server tries credentials in this order:

```
1. OS Keychain  (set via npm run setup or setup_credentials tool)
2. Environment variables  SONARQUBE_URL + SONARQUBE_TOKEN  (legacy fallback)
3. None found → agent is instructed to call setup_credentials
```

---

## Security Model

- ✅ Token encrypted by OS, never in plaintext files
- ✅ Token never appears in `mcp.json`, source code, or git history  
- ✅ Token never passed through the agent — it stays in the server process
- ✅ Agent calls named tools only (`get_vulnerabilities` etc.), never sees raw token
- ✅ Basic auth passwords also stored encrypted (prefixed `BASIC:` internally)

---

## Rotate / Remove Credentials

```bash
# Via CLI
npm run setup          # will ask before overwriting existing creds

# Via agent
"Clear my SonarQube credentials from the keychain"
# → agent calls clear_credentials tool

# Manually (macOS)
open /Applications/Utilities/Keychain\ Access.app
# Search for "sonarqube-mcp"
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Error: Cannot find module 'keytar'` | Run `npm install` again |
| `libsecret not found` (Linux) | `sudo apt-get install libsecret-1-dev` then `npm install` |
| `⚠️ No credentials found` | Run `npm run setup` or ask agent to call `setup_credentials` |
| Token works in browser but not MCP | Ensure token type is **User Token**, not Project token |
| Keychain access dialog on macOS | Allow access — this happens only on first read |
