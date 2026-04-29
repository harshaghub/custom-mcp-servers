#!/usr/bin/env node

/**
 * custom-sonarqube-mcp Server v2
 * Credential resolution: OS Keychain → env vars → prompt via setup_credentials tool
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  keychainGet, keychainSet, keychainDelete, keychainBackend,
  ACCOUNT_URL, ACCOUNT_TOKEN,
} from "./keychain.js";

// ─── Credential Loading ────────────────────────────────────────────────────────

interface Credentials { url: string; token: string; source: "keychain" | "env"; }

function loadCredentials(): Credentials | null {
  const kcUrl = keychainGet(ACCOUNT_URL);
  const kcToken = keychainGet(ACCOUNT_TOKEN);
  if (kcUrl && kcToken) {
    process.stderr.write("[custom-sonarqube-mcp] ✅ Credentials loaded from OS keychain\n");
    return { url: kcUrl, token: kcToken, source: "keychain" };
  }
  const envUrl = process.env.SONARQUBE_URL;
  const envToken = process.env.SONARQUBE_TOKEN;
  if (envUrl && envToken) {
    process.stderr.write("[custom-sonarqube-mcp] ⚠️  Credentials from env vars (run setup to use keychain)\n");
    return { url: envUrl, token: envToken, source: "env" };
  }
  return null;
}

// ─── API Helper ───────────────────────────────────────────────────────────────

function authHeader(token: string): Record<string, string> {
  return token.startsWith("BASIC:")
    ? { Authorization: `Basic ${token.slice(6)}`, "Content-Type": "application/json" }
    : { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function sonarFetch(creds: Credentials, path: string, params: Record<string, string> = {}) {
  const url = new URL(`${creds.url}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString(), { headers: authHeader(creds.token) });
  if (!res.ok) throw new Error(`SonarQube API error ${res.status}: ${await res.text()}`);
  return res.json();
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────

let creds = loadCredentials();

const server = new McpServer({ name: "custom-sonarqube-mcp", version: "2.0.0" });

function requireCreds(): Credentials {
  if (!creds) throw new Error(
    "No SonarQube credentials found. Call setup_credentials with your SonarQube URL and token — " +
    "they will be saved to your OS keychain and loaded automatically next time."
  );
  return creds;
}

// ── Tool: setup_credentials ───────────────────────────────────────────────────
server.registerTool("setup_credentials", {
  title: "Setup SonarQube Credentials",
  description:
    "Saves SonarQube URL and token to the OS keychain so they are loaded automatically " +
    "on every start — no env variables or mcp.json secrets needed. Call this once.",
  inputSchema: z.object({
    sonarqubeUrl: z.string().describe("Your SonarQube URL, e.g. http://localhost:9000"),
    token: z.string().describe("Your SonarQube User Token (generate at My Account → Security)"),
  }),
}, async ({ sonarqubeUrl, token }) => {
  const url = sonarqubeUrl.replace(/\/$/, "");
  try {
    const res = await fetch(`${url}/api/system/status`, { headers: authHeader(token) });
    if (!res.ok) return { content: [{ type: "text" as const, text: JSON.stringify({
      success: false, error: `HTTP ${res.status} — check URL and token.`
    })}]};

    const data = await res.json() as { version?: string; status?: string };
    keychainSet(ACCOUNT_URL, url);
    keychainSet(ACCOUNT_TOKEN, token);
    creds = { url, token, source: "keychain" };

    return { content: [{ type: "text" as const, text: JSON.stringify({
      success: true,
      message: "Credentials saved to OS keychain!",
      backend: keychainBackend(),
      sonarqubeVersion: data.version,
      sonarqubeStatus: data.status,
      note: "Future starts will load credentials automatically — no env vars needed.",
    }, null, 2)}]};
  } catch (err: any) {
    return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: err.message })}]};
  }
});

// ── Tool: clear_credentials ───────────────────────────────────────────────────
server.registerTool("clear_credentials", {
  title: "Clear Saved Credentials",
  description: "Removes SonarQube credentials from the OS keychain.",
  inputSchema: z.object({}),
}, async () => {
  const a = keychainDelete(ACCOUNT_URL);
  const b = keychainDelete(ACCOUNT_TOKEN);
  creds = null;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    cleared: a && b,
    message: a && b ? "Credentials removed from keychain." : "No credentials found.",
  })}]};
});

// ── Tool: verify_connection ───────────────────────────────────────────────────
server.registerTool("verify_connection", {
  title: "Verify SonarQube Connection",
  description: "Tests connectivity and authentication to SonarQube.",
  inputSchema: z.object({}),
  annotations: { readOnlyHint: true },
}, async () => {
  const c = requireCreds();
  const data = await sonarFetch(c, "/api/system/status") as any;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    connected: true, url: c.url, credentialSource: c.source,
    keychainBackend: keychainBackend(),
    serverStatus: data.status, serverVersion: data.version,
  }, null, 2)}]};
});

// ── Tool: list_projects ───────────────────────────────────────────────────────
server.registerTool("list_projects", {
  title: "List SonarQube Projects",
  description: "Lists all projects in SonarQube.",
  inputSchema: z.object({
    search: z.string().optional().describe("Filter by project name"),
    page: z.number().optional().default(1),
    pageSize: z.number().optional().default(20),
  }),
  annotations: { readOnlyHint: true },
}, async ({ search, page, pageSize }) => {
  const c = requireCreds();
  const params: Record<string, string> = { p: String(page ?? 1), ps: String(pageSize ?? 20) };
  if (search) params.q = search;
  const data = await sonarFetch(c, "/api/projects/search", params) as any;
  const projects = (data.components ?? []).map((p: any) => ({
    key: p.key, name: p.name, lastAnalysisDate: p.lastAnalysisDate ?? "never",
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({
    total: data.paging?.total ?? projects.length, projects,
  }, null, 2)}]};
});

// ── Tool: get_vulnerabilities ─────────────────────────────────────────────────
server.registerTool("get_vulnerabilities", {
  title: "Get Vulnerabilities",
  description: "Fetches security vulnerabilities for a SonarQube project.",
  inputSchema: z.object({
    projectKey: z.string().describe("The SonarQube project key"),
    severities: z.enum(["INFO","MINOR","MAJOR","CRITICAL","BLOCKER"]).array().optional(),
    statuses: z.enum(["OPEN","CONFIRMED","REOPENED","RESOLVED","CLOSED"]).array().optional(),
    page: z.number().optional().default(1),
    pageSize: z.number().optional().default(50),
  }),
  annotations: { readOnlyHint: true },
}, async ({ projectKey, severities, statuses, page, pageSize }) => {
  const c = requireCreds();
  const params: Record<string, string> = {
    componentKeys: projectKey, types: "VULNERABILITY",
    p: String(page ?? 1), ps: String(pageSize ?? 50),
    statuses: statuses?.join(",") ?? "OPEN",
  };
  if (severities?.length) params.severities = severities.join(",");
  const data = await sonarFetch(c, "/api/issues/search", params) as any;
  const issues = (data.issues ?? []).map((i: any) => ({
    key: i.key, severity: i.severity, status: i.status, rule: i.rule,
    message: i.message, component: i.component, line: i.line ?? null,
    effort: i.effort ?? null, creationDate: i.creationDate,
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({
    project: projectKey, total: data.paging?.total ?? issues.length, vulnerabilities: issues,
  }, null, 2)}]};
});

// ── Tool: get_vulnerability_detail ────────────────────────────────────────────
server.registerTool("get_vulnerability_detail", {
  title: "Get Vulnerability Detail",
  description: "Full details + remediation guidance for a single vulnerability.",
  inputSchema: z.object({
    issueKey: z.string().describe("Issue key from get_vulnerabilities"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ issueKey }) => {
  const c = requireCreds();
  const data = await sonarFetch(c, "/api/issues/search", {
    issues: issueKey, additionalFields: "comments,rules,transitions",
  }) as any;
  const issue = data.issues?.[0];
  if (!issue) throw new Error(`Issue not found: ${issueKey}`);
  const ruleData = await sonarFetch(c, "/api/rules/show", { key: issue.rule }) as any;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    key: issue.key, severity: issue.severity, status: issue.status,
    message: issue.message, component: issue.component, line: issue.line ?? null,
    rule: issue.rule, ruleName: ruleData.rule?.name,
    remediation: { description: ruleData.rule?.mdDesc ?? null, effort: issue.effort ?? null },
    tags: issue.tags ?? [], creationDate: issue.creationDate,
  }, null, 2)}]};
});

// ── Tool: get_security_hotspots ───────────────────────────────────────────────
server.registerTool("get_security_hotspots", {
  title: "Get Security Hotspots",
  description: "Fetches security hotspots requiring manual review.",
  inputSchema: z.object({
    projectKey: z.string(),
    status: z.enum(["TO_REVIEW","REVIEWED"]).optional().default("TO_REVIEW"),
    page: z.number().optional().default(1),
    pageSize: z.number().optional().default(50),
  }),
  annotations: { readOnlyHint: true },
}, async ({ projectKey, status, page, pageSize }) => {
  const c = requireCreds();
  const data = await sonarFetch(c, "/api/hotspots/search", {
    projectKey, status: status ?? "TO_REVIEW",
    p: String(page ?? 1), ps: String(pageSize ?? 50),
  }) as any;
  const hotspots = (data.hotspots ?? []).map((h: any) => ({
    key: h.key, component: h.component, securityCategory: h.securityCategory,
    vulnerabilityProbability: h.vulnerabilityProbability, status: h.status,
    message: h.message, line: h.line ?? null, creationDate: h.creationDate,
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({
    project: projectKey, total: data.paging?.total, hotspots,
  }, null, 2)}]};
});

// ── Tool: get_project_metrics ─────────────────────────────────────────────────
server.registerTool("get_project_metrics", {
  title: "Get Project Security Metrics",
  description: "Returns security rating, vulnerability counts, and coverage summary.",
  inputSchema: z.object({ projectKey: z.string() }),
  annotations: { readOnlyHint: true },
}, async ({ projectKey }) => {
  const c = requireCreds();
  const metricKeys = [
    "vulnerabilities","security_rating","security_review_rating",
    "security_hotspots","security_hotspots_reviewed",
    "blocker_violations","critical_violations","major_violations","minor_violations",
    "coverage","ncloc",
  ].join(",");
  const data = await sonarFetch(c, "/api/measures/component", { component: projectKey, metricKeys }) as any;
  const m: Record<string, string> = {};
  for (const item of data.component?.measures ?? []) m[item.metric] = item.value;
  const r: Record<string, string> = { "1":"A","2":"B","3":"C","4":"D","5":"E" };
  return { content: [{ type: "text" as const, text: JSON.stringify({
    project: projectKey, name: data.component?.name,
    securityRating: r[m.security_rating] ?? "N/A",
    vulnerabilities: {
      total: m.vulnerabilities ?? "0", blocker: m.blocker_violations ?? "0",
      critical: m.critical_violations ?? "0", major: m.major_violations ?? "0",
      minor: m.minor_violations ?? "0",
    },
    hotspots: { total: m.security_hotspots ?? "0", reviewed: m.security_hotspots_reviewed ?? "0" },
    coverage: m.coverage ?? "N/A", linesOfCode: m.ncloc ?? "N/A",
  }, null, 2)}]};
});

// ─── Start ────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
if (!creds) {
  process.stderr.write(
    "[custom-sonarqube-mcp] ⚠️  No credentials found.\n" +
    "[custom-sonarqube-mcp]    Ask the agent to call setup_credentials with your URL + token.\n"
  );
} else {
  process.stderr.write(`[custom-sonarqube-mcp] 🚀 Running (credentials from: ${creds.source})\n`);
}
