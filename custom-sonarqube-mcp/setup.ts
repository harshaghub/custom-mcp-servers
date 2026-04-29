#!/usr/bin/env node

/**
 * custom-sonarqube-mcp setup
 *
 * Run once:  npm run setup
 *
 * Prompts for SonarQube URL + token (or username/password),
 * validates connectivity, then stores credentials in the OS keychain
 * using built-in CLI tools — no native Node addons required.
 */

import * as readline from "readline/promises";
import { stdin as input, stdout as output, exit } from "process";
import {
  keychainGet,
  keychainSet,
  keychainBackend,
  ACCOUNT_URL,
  ACCOUNT_TOKEN,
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

async function testConnection(url: string, token: string): Promise<boolean> {
  try {
    const headers: Record<string, string> = token.startsWith("BASIC:")
      ? { Authorization: `Basic ${token.slice(6)}` }
      : { Authorization: `Bearer ${token}` };
    const res = await fetch(`${url}/api/system/status`, { headers });
    if (!res.ok) { print(`  ❌  HTTP ${res.status}`); return false; }
    const data = (await res.json()) as { status?: string; version?: string };
    print(`  ✅  Connected! SonarQube ${data.version ?? ""} — status: ${data.status}`);
    return true;
  } catch (err: any) {
    print(`  ❌  ${err.message}`);
    return false;
  }
}

async function main() {
  print("");
  print("╔══════════════════════════════════════════════╗");
  print("║    custom-sonarqube-mcp — First-time Setup   ║");
  print("╚══════════════════════════════════════════════╝");
  print("");
  print(`Keychain backend: ${keychainBackend()}`);
  print("Credentials stored securely — no env variables needed.\n");

  const existingUrl = keychainGet(ACCOUNT_URL);
  const existingToken = keychainGet(ACCOUNT_TOKEN);

  const rl = readline.createInterface({ input, output, terminal: true });

  if (existingUrl && existingToken) {
    print(`Found existing credentials for: ${existingUrl}`);
    const overwrite = (await rl.question("Overwrite them? (y/N): ")).trim();
    if (overwrite.toLowerCase() !== "y") {
      print("\nSetup cancelled. Existing credentials kept.");
      rl.close(); return;
    }
    print("");
  }

  let sqUrl = (await rl.question("SonarQube URL (e.g. http://localhost:9000): ")).trim().replace(/\/$/, "");
  if (!sqUrl.startsWith("http")) { print("❌  URL must start with http:// or https://"); rl.close(); exit(1); }

  print("");
  print("Authentication method:");
  print("  1) API Token  (recommended — SonarQube → My Account → Security → Generate Token)");
  print("  2) Username / Password");
  const authChoice = (await rl.question("Choose (1 or 2): ")).trim();
  rl.close();

  let token: string;

  if (authChoice === "2") {
    const rl2 = readline.createInterface({ input, output, terminal: true });
    const username = (await rl2.question("Username: ")).trim();
    rl2.close();
    const password = await promptSecret("Password: ");
    print(""); print("  Authenticating…");
    const basicAuth = Buffer.from(`${username}:${password}`).toString("base64");
    if (!await testConnection(sqUrl, `BASIC:${basicAuth}`)) { exit(1); }
    token = `BASIC:${basicAuth}`;
  } else {
    print("\nGenerate: SonarQube → My Account → Security → Generate Token (User Token)\n");
    token = await promptSecret("Paste your token: ");
    print(""); print("  Testing connection…");
    if (!await testConnection(sqUrl, token)) { print("\nSetup aborted."); exit(1); }
  }

  print(`\n  Saving to ${keychainBackend()}…`);
  keychainSet(ACCOUNT_URL, sqUrl);
  keychainSet(ACCOUNT_TOKEN, token);

  print("");
  print("╔══════════════════════════════════════════════╗");
  print("║  ✅  Setup complete!                         ║");
  print("╚══════════════════════════════════════════════╝");
  print(`\n  URL: ${sqUrl}`);
  print(`  Backend: ${keychainBackend()}`);
  print("\nThe MCP server will now authenticate automatically.\n");
}

main().catch((err) => { console.error("Setup error:", err); exit(1); });
