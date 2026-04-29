/**
 * keychain.ts
 *
 * Cross-platform OS keychain access using built-in CLI tools.
 * NO native Node addons — works on any Node version including v25.
 *
 *   macOS   → `security` CLI  (Keychain Access)
 *   Windows → `cmdkey` CLI    (Credential Vault)
 *   Linux   → `secret-tool`   (libsecret / GNOME Keyring)
 *             falls back to ~/.custom-sonarqube-mcp-credentials (AES-256-GCM encrypted)
 */

import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as crypto from "crypto";

const SERVICE = "custom-sonarqube-mcp";

// ─── macOS ────────────────────────────────────────────────────────────────────

function macGet(account: string): string | null {
  try {
    const result = execSync(
      `security find-generic-password -s "${SERVICE}" -a "${account}" -w 2>/dev/null`,
      { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    ).trim();
    return result || null;
  } catch {
    return null;
  }
}

function macSet(account: string, value: string): void {
  // Delete existing first (add fails if entry exists)
  try {
    execSync(
      `security delete-generic-password -s "${SERVICE}" -a "${account}" 2>/dev/null`,
      { stdio: "pipe" }
    );
  } catch { /* not found — fine */ }

  execSync(
    `security add-generic-password -s "${SERVICE}" -a "${account}" -w "${value.replace(/"/g, '\\"')}"`,
    { stdio: "pipe" }
  );
}

function macDelete(account: string): boolean {
  try {
    execSync(
      `security delete-generic-password -s "${SERVICE}" -a "${account}"`,
      { stdio: "pipe" }
    );
    return true;
  } catch {
    return false;
  }
}

// ─── Windows ──────────────────────────────────────────────────────────────────

function winTarget(account: string) {
  return `${SERVICE}/${account}`;
}

function winGet(account: string): string | null {
  try {
    // PowerShell: read credential from vault
    const ps = `
      $cred = Get-StoredCredential -Target '${winTarget(account)}' -ErrorAction SilentlyContinue
      if ($cred) { $cred.GetNetworkCredential().Password }
    `.trim();
    const result = execSync(`powershell -NoProfile -Command "${ps}"`, {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    return result || null;
  } catch {
    // Fallback: try cmdkey list + CredRead via powershell without module
    try {
      const ps2 = `
        Add-Type -AssemblyName System.Security
        $target = '${winTarget(account)}'
        $cred = [System.Net.NetworkCredential]::new('', (
          [Windows.Security.Credentials.PasswordVault]::new().Retrieve($target, $target).Password
        ))
        $cred.Password
      `.replace(/\n\s+/g, "; ");
      return execSync(`powershell -NoProfile -Command "${ps2}"`, {
        encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
      }).trim() || null;
    } catch {
      return null;
    }
  }
}

function winSet(account: string, value: string): void {
  const target = winTarget(account);
  execSync(
    `cmdkey /generic:"${target}" /user:"${account}" /pass:"${value}"`,
    { stdio: "pipe" }
  );
}

function winDelete(account: string): boolean {
  try {
    execSync(`cmdkey /delete:"${winTarget(account)}"`, { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

// ─── Linux (secret-tool) ──────────────────────────────────────────────────────

function linuxGet(account: string): string | null {
  try {
    const result = execSync(
      `secret-tool lookup service "${SERVICE}" account "${account}"`,
      { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    ).trim();
    return result || null;
  } catch {
    return null;
  }
}

function linuxSet(account: string, value: string): void {
  // secret-tool store reads password from stdin
  execSync(
    `echo -n "${value.replace(/"/g, '\\"')}" | secret-tool store --label="${SERVICE}:${account}" service "${SERVICE}" account "${account}"`,
    { stdio: ["pipe", "pipe", "pipe"] }
  );
}

function linuxDelete(account: string): boolean {
  try {
    execSync(`secret-tool clear service "${SERVICE}" account "${account}"`, {
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

// ─── Encrypted file fallback (Linux headless / CI) ───────────────────────────
// Uses AES-256-GCM with a key derived from machine-id + username.
// Not as secure as a keyring but better than plaintext.

function fallbackKeyPath(): string {
  return path.join(os.homedir(), ".custom-sonarqube-mcp-credentials");
}

function fallbackDeriveKey(): Buffer {
  // Machine-specific key: hostname + username + home dir
  const material = `${os.hostname()}:${os.userInfo().username}:${os.homedir()}`;
  return crypto.createHash("sha256").update(material).digest();
}

function fallbackGet(account: string): string | null {
  try {
    const raw = fs.readFileSync(fallbackKeyPath(), "utf8");
    const store = JSON.parse(raw) as Record<string, string>;
    const encrypted = store[account];
    if (!encrypted) return null;

    const buf = Buffer.from(encrypted, "base64");
    const iv = buf.subarray(0, 12);
    const authTag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);

    const key = fallbackDeriveKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    return decipher.update(ciphertext, undefined, "utf8") + decipher.final("utf8");
  } catch {
    return null;
  }
}

function fallbackSet(account: string, value: string): void {
  let store: Record<string, string> = {};
  try {
    store = JSON.parse(fs.readFileSync(fallbackKeyPath(), "utf8"));
  } catch { /* new file */ }

  const key = fallbackDeriveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const combined = Buffer.concat([iv, authTag, ciphertext]);

  store[account] = combined.toString("base64");
  fs.writeFileSync(fallbackKeyPath(), JSON.stringify(store, null, 2), {
    mode: 0o600, // owner read/write only
  });
}

function fallbackDelete(account: string): boolean {
  try {
    const store = JSON.parse(fs.readFileSync(fallbackKeyPath(), "utf8")) as Record<string, string>;
    if (!(account in store)) return false;
    delete store[account];
    fs.writeFileSync(fallbackKeyPath(), JSON.stringify(store, null, 2), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

// ─── Platform dispatch ────────────────────────────────────────────────────────

type Platform = "mac" | "win" | "linux" | "fallback";

function detectPlatform(): Platform {
  if (process.platform === "darwin") return "mac";
  if (process.platform === "win32") return "win";
  // Linux: check if secret-tool is available
  try {
    execSync("which secret-tool", { stdio: "pipe" });
    return "linux";
  } catch {
    return "fallback";
  }
}

const PLATFORM = detectPlatform();

export function keychainGet(account: string): string | null {
  switch (PLATFORM) {
    case "mac":      return macGet(account);
    case "win":      return winGet(account);
    case "linux":    return linuxGet(account);
    default:         return fallbackGet(account);
  }
}

export function keychainSet(account: string, value: string): void {
  switch (PLATFORM) {
    case "mac":      macSet(account, value); break;
    case "win":      winSet(account, value); break;
    case "linux":    linuxSet(account, value); break;
    default:         fallbackSet(account, value);
  }
}

export function keychainDelete(account: string): boolean {
  switch (PLATFORM) {
    case "mac":      return macDelete(account);
    case "win":      return winDelete(account);
    case "linux":    return linuxDelete(account);
    default:         return fallbackDelete(account);
  }
}

export function keychainBackend(): string {
  switch (PLATFORM) {
    case "mac":      return "macOS Keychain Access";
    case "win":      return "Windows Credential Vault";
    case "linux":    return "Linux libsecret (secret-tool)";
    default:         return "Encrypted file (~/.custom-sonarqube-mcp-credentials)";
  }
}

export const ACCOUNT_URL = "sonarqube-url";
export const ACCOUNT_TOKEN = "sonarqube-token";
