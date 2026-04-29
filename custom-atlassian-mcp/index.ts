#!/usr/bin/env node

/**
 * custom-atlassian-mcp Server
 * Credential resolution: OS Keychain → env vars → prompt via setup_credentials tool
 *
 * Provides tools for:
 *   - Jira: create/read/update issues, search, transitions
 *   - Confluence: read pages, search
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  keychainGet, keychainSet, keychainDelete, keychainBackend,
  ACCOUNT_EMAIL, ACCOUNT_TOKEN, ACCOUNT_BASE_URL,
} from "./keychain.js";

// ─── Credential Loading ────────────────────────────────────────────────────────

interface Credentials { baseUrl: string; email: string; token: string; source: "keychain" | "env"; }

function loadCredentials(): Credentials | null {
  const kcUrl   = keychainGet(ACCOUNT_BASE_URL);
  const kcEmail = keychainGet(ACCOUNT_EMAIL);
  const kcToken = keychainGet(ACCOUNT_TOKEN);
  if (kcUrl && kcEmail && kcToken) {
    process.stderr.write("[custom-atlassian-mcp] ✅ Credentials loaded from OS keychain\n");
    return { baseUrl: kcUrl, email: kcEmail, token: kcToken, source: "keychain" };
  }
  const envUrl   = process.env.ATLASSIAN_BASE_URL;
  const envEmail = process.env.ATLASSIAN_EMAIL;
  const envToken = process.env.ATLASSIAN_API_TOKEN;
  if (envUrl && envEmail && envToken) {
    process.stderr.write("[custom-atlassian-mcp] ⚠️  Credentials from env vars (run setup to use keychain)\n");
    return { baseUrl: envUrl, email: envEmail, token: envToken, source: "env" };
  }
  return null;
}

// ─── API Helper ───────────────────────────────────────────────────────────────

function basicAuth(email: string, token: string): string {
  return "Basic " + Buffer.from(`${email}:${token}`).toString("base64");
}

async function atlassianFetch(
  creds: Credentials,
  path: string,
  options: { method?: string; body?: unknown; params?: Record<string, string> } = {}
) {
  const url = new URL(`${creds.baseUrl}${path}`);
  if (options.params) {
    Object.entries(options.params).forEach(([k, v]) => url.searchParams.set(k, v));
  }
  const res = await fetch(url.toString(), {
    method: options.method ?? "GET",
    headers: {
      Authorization: basicAuth(creds.email, creds.token),
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-FROM": "custom-atlassian-mcp",
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Atlassian API error ${res.status}: ${text}`);
  }
  // 204 No Content
  if (res.status === 204) return {};
  return res.json();
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────

let creds = loadCredentials();

const server = new McpServer({ name: "custom-atlassian-mcp", version: "1.0.0" });

function requireCreds(): Credentials {
  if (!creds) throw new Error(
    "No Atlassian credentials found. Call setup_credentials with your Atlassian base URL, " +
    "email and API token — they will be saved to your OS keychain and loaded automatically next time."
  );
  return creds;
}

// ══════════════════════════════════════════════════════════════════════════════
// CREDENTIAL TOOLS
// ══════════════════════════════════════════════════════════════════════════════

server.registerTool("setup_credentials", {
  title: "Setup Atlassian Credentials",
  description:
    "Saves Atlassian base URL, email and API token to the OS keychain so they are loaded " +
    "automatically on every start. Call this once. Generate an API token at: " +
    "https://id.atlassian.com/manage-profile/security/api-tokens",
  inputSchema: z.object({
    baseUrl: z.string().describe("Your Atlassian base URL, e.g. https://myorg.atlassian.net"),
    email:   z.string().describe("Your Atlassian account email"),
    token:   z.string().describe("Your Atlassian API token"),
  }),
}, async ({ baseUrl, email, token }) => {
  const url = baseUrl.replace(/\/$/, "");
  try {
    // Validate by calling the myself endpoint
    const res = await fetch(`${url}/rest/api/3/myself`, {
      headers: {
        Authorization: "Basic " + Buffer.from(`${email}:${token}`).toString("base64"),
        Accept: "application/json",
      },
    });
    if (!res.ok) return { content: [{ type: "text" as const, text: JSON.stringify({
      success: false, error: `HTTP ${res.status} — check base URL, email and token.`
    })}]};

    const me = await res.json() as { displayName?: string; emailAddress?: string };
    keychainSet(ACCOUNT_BASE_URL, url);
    keychainSet(ACCOUNT_EMAIL, email);
    keychainSet(ACCOUNT_TOKEN, token);
    creds = { baseUrl: url, email, token, source: "keychain" };

    return { content: [{ type: "text" as const, text: JSON.stringify({
      success: true,
      message: "Credentials saved to OS keychain!",
      backend: keychainBackend(),
      authenticatedAs: me.displayName,
      email: me.emailAddress,
      note: "Future starts will load credentials automatically — no env vars needed.",
    }, null, 2)}]};
  } catch (err: any) {
    return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: err.message })}]};
  }
});

server.registerTool("clear_credentials", {
  title: "Clear Atlassian Credentials",
  description: "Removes Atlassian credentials from the OS keychain.",
  inputSchema: z.object({}),
}, async () => {
  const a = keychainDelete(ACCOUNT_BASE_URL);
  const b = keychainDelete(ACCOUNT_EMAIL);
  const c = keychainDelete(ACCOUNT_TOKEN);
  creds = null;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    cleared: a && b && c,
    message: (a && b && c) ? "Credentials removed from keychain." : "No credentials found.",
  })}]};
});

server.registerTool("verify_connection", {
  title: "Verify Atlassian Connection",
  description: "Tests connectivity and authentication to Atlassian.",
  inputSchema: z.object({}),
  annotations: { readOnlyHint: true },
}, async () => {
  const c = requireCreds();
  const me = await atlassianFetch(c, "/rest/api/3/myself") as any;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    connected: true,
    baseUrl: c.baseUrl,
    credentialSource: c.source,
    keychainBackend: keychainBackend(),
    authenticatedAs: me.displayName,
    email: me.emailAddress,
    accountId: me.accountId,
  }, null, 2)}]};
});

// ══════════════════════════════════════════════════════════════════════════════
// JIRA TOOLS
// ══════════════════════════════════════════════════════════════════════════════

server.registerTool("jira_get_issue", {
  title: "Get Jira Issue",
  description: "Fetches full details of a Jira issue by key (e.g. PROJ-123).",
  inputSchema: z.object({
    issueKey: z.string().describe("Jira issue key, e.g. MIST-12345"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ issueKey }) => {
  const c = requireCreds();
  const data = await atlassianFetch(c, `/rest/api/3/issue/${issueKey}`) as any;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    key: data.key,
    summary: data.fields?.summary,
    status: data.fields?.status?.name,
    assignee: data.fields?.assignee?.displayName ?? "Unassigned",
    reporter: data.fields?.reporter?.displayName,
    priority: data.fields?.priority?.name,
    issueType: data.fields?.issuetype?.name,
    labels: data.fields?.labels,
    created: data.fields?.created,
    updated: data.fields?.updated,
    description: data.fields?.description,
  }, null, 2)}]};
});

server.registerTool("jira_search_issues", {
  title: "Search Jira Issues",
  description: "Search Jira using JQL query.",
  inputSchema: z.object({
    jql:      z.string().describe("JQL query, e.g. project=MIST AND status=Open"),
    maxResults: z.number().optional().default(20),
    fields:   z.array(z.string()).optional().describe("Fields to return, e.g. [summary, status, assignee]"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ jql, maxResults, fields }) => {
  const c = requireCreds();
  const body = {
    jql,
    maxResults: maxResults ?? 20,
    fields: fields ?? ["summary", "status", "assignee", "priority", "issuetype", "labels", "created"],
  };
  const data = await atlassianFetch(c, "/rest/api/3/issue/search", { method: "POST", body }) as any;
  const issues = (data.issues ?? []).map((i: any) => ({
    key: i.key,
    summary: i.fields?.summary,
    status: i.fields?.status?.name,
    assignee: i.fields?.assignee?.displayName ?? "Unassigned",
    priority: i.fields?.priority?.name,
    issueType: i.fields?.issuetype?.name,
    labels: i.fields?.labels,
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({
    total: data.total, returned: issues.length, issues,
  }, null, 2)}]};
});

server.registerTool("jira_create_issue", {
  title: "Create Jira Issue",
  description: "Creates a new Jira issue (Task, Bug, Story, Sub-task, etc.).",
  inputSchema: z.object({
    projectKey:   z.string().describe("Jira project key, e.g. MIST"),
    summary:      z.string().describe("Issue summary/title"),
    issueType:    z.string().describe("Issue type: Task, Bug, Story, Sub-task"),
    description:  z.string().optional().describe("Issue description (plain text)"),
    priority:     z.string().optional().describe("Priority: Highest, High, Medium, Low, Lowest"),
    labels:       z.array(z.string()).optional(),
    assigneeAccountId: z.string().optional().describe("Assignee's Atlassian account ID"),
    parentKey:    z.string().optional().describe("Parent issue key for sub-tasks"),
    epicKey:      z.string().optional().describe("Epic link key"),
  }),
}, async ({ projectKey, summary, issueType, description, priority, labels, assigneeAccountId, parentKey, epicKey }) => {
  const c = requireCreds();

  const fields: Record<string, any> = {
    project: { key: projectKey },
    summary,
    issuetype: { name: issueType },
  };

  if (description) {
    fields.description = {
      type: "doc", version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: description }] }],
    };
  }
  if (priority) fields.priority = { name: priority };
  if (labels?.length) fields.labels = labels;
  if (assigneeAccountId) fields.assignee = { accountId: assigneeAccountId };
  if (parentKey) fields.parent = { key: parentKey };
  if (epicKey) fields["customfield_10014"] = epicKey;

  const data = await atlassianFetch(c, "/rest/api/3/issue", { method: "POST", body: { fields } }) as any;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    success: true,
    key: data.key,
    id: data.id,
    url: `${c.baseUrl}/browse/${data.key}`,
  }, null, 2)}]};
});

server.registerTool("jira_update_issue", {
  title: "Update Jira Issue",
  description: "Updates fields on an existing Jira issue.",
  inputSchema: z.object({
    issueKey:   z.string().describe("Issue key, e.g. MIST-123"),
    summary:    z.string().optional(),
    description: z.string().optional(),
    priority:   z.string().optional(),
    labels:     z.array(z.string()).optional(),
    assigneeAccountId: z.string().optional(),
  }),
}, async ({ issueKey, summary, description, priority, labels, assigneeAccountId }) => {
  const c = requireCreds();
  const fields: Record<string, any> = {};
  if (summary) fields.summary = summary;
  if (description) {
    fields.description = {
      type: "doc", version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: description }] }],
    };
  }
  if (priority) fields.priority = { name: priority };
  if (labels) fields.labels = labels;
  if (assigneeAccountId) fields.assignee = { accountId: assigneeAccountId };

  await atlassianFetch(c, `/rest/api/3/issue/${issueKey}`, { method: "PUT", body: { fields } });
  return { content: [{ type: "text" as const, text: JSON.stringify({
    success: true, key: issueKey, url: `${c.baseUrl}/browse/${issueKey}`,
  }, null, 2)}]};
});

server.registerTool("jira_add_comment", {
  title: "Add Comment to Jira Issue",
  description: "Adds a comment to a Jira issue.",
  inputSchema: z.object({
    issueKey: z.string().describe("Issue key, e.g. MIST-123"),
    comment:  z.string().describe("Comment text"),
  }),
}, async ({ issueKey, comment }) => {
  const c = requireCreds();
  const body = {
    body: {
      type: "doc", version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: comment }] }],
    },
  };
  const data = await atlassianFetch(c, `/rest/api/3/issue/${issueKey}/comment`, { method: "POST", body }) as any;
  return { content: [{ type: "text" as const, text: JSON.stringify({
    success: true, commentId: data.id, created: data.created,
  }, null, 2)}]};
});

server.registerTool("jira_get_transitions", {
  title: "Get Jira Issue Transitions",
  description: "Lists available workflow transitions for a Jira issue.",
  inputSchema: z.object({
    issueKey: z.string().describe("Issue key, e.g. MIST-123"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ issueKey }) => {
  const c = requireCreds();
  const data = await atlassianFetch(c, `/rest/api/3/issue/${issueKey}/transitions`) as any;
  const transitions = (data.transitions ?? []).map((t: any) => ({
    id: t.id, name: t.name, to: t.to?.name,
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({ issueKey, transitions }, null, 2)}]};
});

server.registerTool("jira_transition_issue", {
  title: "Transition Jira Issue",
  description: "Moves a Jira issue to a new workflow state using a transition ID.",
  inputSchema: z.object({
    issueKey:     z.string().describe("Issue key, e.g. MIST-123"),
    transitionId: z.string().describe("Transition ID from jira_get_transitions"),
  }),
}, async ({ issueKey, transitionId }) => {
  const c = requireCreds();
  await atlassianFetch(c, `/rest/api/3/issue/${issueKey}/transitions`, {
    method: "POST",
    body: { transition: { id: transitionId } },
  });
  return { content: [{ type: "text" as const, text: JSON.stringify({
    success: true, issueKey, transitionId,
  }, null, 2)}]};
});

server.registerTool("jira_list_projects", {
  title: "List Jira Projects",
  description: "Lists accessible Jira projects.",
  inputSchema: z.object({
    query: z.string().optional().describe("Filter projects by name"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ query }) => {
  const c = requireCreds();
  const params: Record<string, string> = { maxResults: "50" };
  if (query) params.query = query;
  const data = await atlassianFetch(c, "/rest/api/3/project/search", { params }) as any;
  const projects = (data.values ?? []).map((p: any) => ({
    key: p.key, name: p.name, type: p.projectTypeKey, lead: p.lead?.displayName,
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({
    total: data.total, projects,
  }, null, 2)}]};
});

// ══════════════════════════════════════════════════════════════════════════════
// CONFLUENCE TOOLS
// ══════════════════════════════════════════════════════════════════════════════

server.registerTool("confluence_get_page", {
  title: "Get Confluence Page",
  description: "Fetches a Confluence page by ID and returns its content as plain text.",
  inputSchema: z.object({
    pageId: z.string().describe("Confluence page ID (the number in the URL)"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ pageId }) => {
  const c = requireCreds();
  const data = await atlassianFetch(c, `/wiki/rest/api/content/${pageId}`, {
    params: { expand: "body.storage,metadata.labels,version,ancestors" },
  }) as any;

  // Strip HTML tags for readability
  const html = data.body?.storage?.value ?? "";
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&rsquo;/g, "'");

  return { content: [{ type: "text" as const, text: JSON.stringify({
    id: data.id,
    title: data.title,
    space: data.space?.key,
    version: data.version?.number,
    url: `${c.baseUrl}/wiki${data._links?.webui ?? ""}`,
    lastModified: data.version?.when,
    labels: (data.metadata?.labels?.results ?? []).map((l: any) => l.name),
    content: text,
  }, null, 2)}]};
});

server.registerTool("confluence_search", {
  title: "Search Confluence",
  description: "Searches Confluence using CQL (Confluence Query Language).",
  inputSchema: z.object({
    cql:        z.string().describe("CQL query, e.g. space=CO AND title~\"flink\""),
    maxResults: z.number().optional().default(10),
  }),
  annotations: { readOnlyHint: true },
}, async ({ cql, maxResults }) => {
  const c = requireCreds();
  const data = await atlassianFetch(c, "/wiki/rest/api/content/search", {
    params: { cql, limit: String(maxResults ?? 10), expand: "version" },
  }) as any;
  const results = (data.results ?? []).map((r: any) => ({
    id: r.id,
    title: r.title,
    type: r.type,
    space: r.space?.key,
    url: `${c.baseUrl}/wiki${r._links?.webui ?? ""}`,
    lastModified: r.version?.when,
  }));
  return { content: [{ type: "text" as const, text: JSON.stringify({
    total: data.totalSize, returned: results.length, results,
  }, null, 2)}]};
});

server.registerTool("confluence_get_page_by_title", {
  title: "Get Confluence Page by Title",
  description: "Finds a Confluence page by space key and title.",
  inputSchema: z.object({
    spaceKey: z.string().describe("Confluence space key, e.g. CO"),
    title:    z.string().describe("Page title (exact or partial)"),
  }),
  annotations: { readOnlyHint: true },
}, async ({ spaceKey, title }) => {
  const c = requireCreds();
  const cql = `space="${spaceKey}" AND title~"${title}" ORDER BY lastModified DESC`;
  const data = await atlassianFetch(c, "/wiki/rest/api/content/search", {
    params: { cql, limit: "5", expand: "body.storage,version" },
  }) as any;
  const results = (data.results ?? []).map((r: any) => {
    const html = r.body?.storage?.value ?? "";
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&rsquo;/g, "'");
    return {
      id: r.id, title: r.title,
      url: `${c.baseUrl}/wiki${r._links?.webui ?? ""}`,
      lastModified: r.version?.when,
      content: text.slice(0, 5000),
    };
  });
  return { content: [{ type: "text" as const, text: JSON.stringify({
    total: data.totalSize, results,
  }, null, 2)}]};
});

// ─── Start ────────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write("[custom-atlassian-mcp] Server running\n");
