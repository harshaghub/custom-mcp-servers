#!/usr/bin/env node

/**
 * custom-atlassian-mcp setup CLI
 *
 * Run once:  npm run setup
 *
 * Prompts for Atlassian base URL, email and API token,
 * validates connectivity, then stores credentials in the OS keychain.
 */

import * as readline from "readline/promises";
import { stdin as input, stdout as output, exit } from "process";
import {
  keychainGet,
  keychainSet,
  keychainBackend,
  ACCOUNT_EMAIL,
  ACCOUNT_TOKEN,
  ACCOUNT_BASE_URL,
} from "./keychain.js";

function print(msg: string) {
  output.write(msg + "\n");
}

async function promptSecret(question: string): Promise<string> {
  return new Promise((resolve) => {
    output.write(question);
    let value = "";
    input.setRawMode(true);
    input.resume();
    const onData = (buf: Buffer) => {
      const str = buf.toString();
      for (const c of str) {
        if (c === "\n" || c === "\r" || c === "\u0004") {
          input.setRawMode(false);
          input.pause();
          input.removeListener("data", onData);
          output.write("\n");
          resolve(value);
          return;
        } else if (c === "\u0003") {
          output.write("\n");
          exit(1);
        } else if (c === "\u007f" || c === "\b") {
          if (value.length > 0) { value = value.slice(0, -1); output.write("\b \b"); }
        } else {
          value += c;
          output.write("*");
        }
      }
    };
    input.on("data", onData);
  });
}

async function testConnection(baseUrl: string, email: string, token: string): Promise<{ ok: boolean; name?: string }> {
  try {
    const res = await fetch(`${baseUrl}/rest/api/3/myself`, {
      headers: {
        Authorization: "Basic " + Buffer.from(`${email}:${token}`).toString("base64"),
        Accept: "application/json",
      },
    });
    if (!res.ok) return { ok: false };
    const data = await res.json() as { displayName?: string };
    return { ok: true, name: data.displayName };
  } catch {
    return { ok: false };
  }
}

async function main() {
  print("");
  print("╔══════════════════════════════════════════════╗");
  print("║    custom-atlassian-mcp Server — Setup       ║");
  print("╚══════════════════════════════════════════════╝");
  print("");
  print(`Keychain backend: ${keychainBackend()}`);
  print("");

  // Show existing credentials
  const existingUrl   = keychainGet(ACCOUNT_BASE_URL);
  const existingEmail = keychainGet(ACCOUNT_EMAIL);
  if (existingUrl && existingEmail) {
    print(`⚠️  Existing credentials found:`);
    print(`   URL:   ${existingUrl}`);
    print(`   Email: ${existingEmail}`);
    print("");
  }

  const rl = readline.createInterface({ input, output });

  print("Generate an API token at: https://id.atlassian.com/manage-profile/security/api-tokens");
  print("");

  const baseUrl = (await rl.question("Atlassian base URL [https://yourorg.atlassian.net]: ")).trim()
    || "https://yourorg.atlassian.net";

  const email = (await rl.question("Atlassian email: ")).trim();
  if (!email) { print("❌ Email is required."); rl.close(); exit(1); }

  rl.close();

  const token = await promptSecret("API token (input hidden): ");
  if (!token) { print("❌ API token is required."); exit(1); }

  print("");
  print("🔍 Testing connection...");

  const result = await testConnection(baseUrl.replace(/\/$/, ""), email, token);
  if (!result.ok) {
    print("❌ Connection failed — check your base URL, email and API token.");
    exit(1);
  }

  print(`✅ Connected as: ${result.name}`);

  keychainSet(ACCOUNT_BASE_URL, baseUrl.replace(/\/$/, ""));
  keychainSet(ACCOUNT_EMAIL, email);
  keychainSet(ACCOUNT_TOKEN, token);

  print("");
  print("🔐 Credentials saved to OS keychain!");
  print("   The MCP server will load them automatically on next start.");
  print("");
  print("Add to your VS Code MCP config (.vscode/mcp.json):");
  print(`  {`);
  print(`    "servers": {`);
  print(`      "atlassian": {`);
  print(`        "type": "stdio",`);
  print(`        "command": "node",`);
  print(`        "args": ["${process.cwd().replace('my-mcp-servers-atlassian', 'custom-atlassian-mcp')}/build/index.js"]`);
  print(`      }`);
  print(`    }`);
  print(`  }`);
  print("");
}

main().catch((err) => { print(`❌ Error: ${err.message}`); exit(1); });
