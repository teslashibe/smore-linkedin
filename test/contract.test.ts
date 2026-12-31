import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { blueprint as linkedin } from "../gui/blueprint.ts"
import { Grant, loopback, origin, type CampAccount } from "../gui/core/grant.ts"
import { Transport, pollReceipt } from "../gui/core/transport.ts"
import { Contract, linkedInWorkspace, Refusal, refusal } from "../gui/core/contract.ts"
import type { Blueprint, RpcRequest, Result, Session } from "../gui/core/types.ts"

const space = "11111111-2222-3333-4444-555555555555"
const spec: Blueprint = { id: "smore-example", name: "Example", role: "Test", slash: "/example",
  shortcut: "alt+shift+e", scopes: ["agents:read"], requiredTools: ["smore_list_agents"] }
const readScopes = ["linkedin:outreach:read", "linkedin:activity:read", "linkedin:inbox:read"]
const verifier = "A".repeat(43)
const challenge = createHash("sha256").update(verifier).digest("base64url")
const state = "B".repeat(43)
const code = "C".repeat(43)
const callback = `http://127.0.0.1:41234/callback?state=${state}&code=${code}&iss=${encodeURIComponent(origin())}`
const tool = (name: string) => ({ name, inputSchema: { type: "object" } })
const list = { tools: spec.requiredTools.map(tool) }
const resource = origin() + "/api/v1/mcp"
const success = (request: RpcRequest, result: unknown) => ({ status: 200, json: { id: request.id, jsonrpc: "2.0", result } })
const is = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code

function fixture(blueprint = spec, account?: () => CampAccount | null | undefined) {
  const vault = new Map<string, string>()
  const links: string[] = []
  const requests: HttpRequest[] = []
  let stopped = 0
  let expire: () => void = () => {}
  let accept: (url: string) => void = () => {}
  const options = { refresh: true, reject: false, revocation: true, unavailable: false, forbidden: false,
    scope: blueprint.scopes.join(" "), listed: blueprint.requiredTools.slice() }
  const secrets = {
    Available: () => !options.unavailable,
    GetAsync: async (key: string) => vault.get(key) ?? null,
    SetAsync: async (key: string, value: string) => { vault.set(key, value); return true },
    DeleteAsync: async (key: string) => vault.delete(key),
  }
  const http = { async FetchAsync(request: HttpRequest) {
    requests.push(request)
    if (request.url === origin() + "/oauth/register") return { ok: true, json: { client_id: "native-id" } }
    if (request.url === origin() + "/oauth/token") {
      const renewing = request.body?.includes("grant_type=refresh_token")
      if (renewing && !options.refresh) return { ok: false, status: 400 }
      return { ok: true, json: { resource, token_type: "Bearer", scope: options.scope,
        access_token: renewing ? "new-access" : "private-access", refresh_token: renewing ? "new-refresh" : "private-refresh" } }
    }
    if (request.url === origin() + "/.well-known/oauth-authorization-server") return {
      ok: true, json: { issuer: origin(), revocation_endpoint: options.revocation ? origin() + "/oauth/revoke" : "https://example.net/revoke" },
    }
    if (request.url === origin() + "/oauth/revoke") return { ok: true }
    if (request.url !== resource) throw new Error("Unrecognized route")
    if (options.forbidden || (options.reject && request.headers?.Authorization === "Bearer private-access")) return { status: 401 }
    return success(request.json, request.json.method === "tools/list" ? { tools: options.listed.map(tool) } : { structuredContent: { agents: [] } })
  } } as HttpService
  const grant = Grant(blueprint, secrets, http, (onAccept, onExpire) => {
    accept = onAccept
    expire = onExpire
    return { ready: Promise.resolve({ port: 41234, verifier, challenge, state }), stop() { stopped++ } }
  }, url => links.push(url), () => {}, account)
  const api = Contract(blueprint, Transport(grant))
  async function ready() {
    await grant.start()
    await grant.accept(callback)
    await grant.choose(space, api.tools)
    assert.equal(grant.phase, "ready")
  }
  return { grant, api, vault, links, requests, options, ready, secrets, http,
    stopped: () => stopped, expire: () => expire(), browser: (url: string) => accept(url) }
}

test("the loopback listener uses S256, rejects a foreign state and accepts the matching query", async () => {
  const host = { Spawn(spec: ProcessSpec) {
    assert.equal(spec.program, "openwork-python")
    const child = spawn(process.env.PYTHON312 || "python3", spec.args ?? [], { stdio: ["ignore", "pipe", "ignore"] })
    return {
      Running: () => child.exitCode === null, Kill: () => child.kill(),
      Output: { Connect: (f: (stream: string, text: string) => void) => child.stdout.on("data", data => {
        f("stdout", data.toString().slice(0, 5))
        f("stdout", data.toString().slice(5))
      }) },
      Exited: { Connect: (f: () => void) => child.on("exit", f) },
    }
  } } as unknown as ProcessService
  let resolve!: (url: string) => void
  const done = new Promise<string>(r => { resolve = r })
  const server = loopback(host)(resolve, () => resolve("expired"))
  try {
    const info = await server.ready
    assert.equal(createHash("sha256").update(info.verifier).digest("base64url"), info.challenge)
    const path = `http://127.0.0.1:${info.port}/callback?code=${code}&state=`
    assert.equal((await fetch(path + "wrong")).status, 400)
    const response = await fetch(path + info.state)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.equal(await done, path + info.state)
  } finally { server.stop() }
})

test("only production and explicit loopback development addresses can receive a grant", () => {
  assert.equal(origin(), "https://app.makesmores.com")
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) assert.equal(origin(`http://${host}:8080`), `http://${host}:8080`)
  for (const bad of ["http://app.makesmores.com", "https://example.com", "http://localhost:65536",
    "http://127.0.0.1:80@other", "http://127.0.0.1:1/path", "http://localhost.attacker:80", "http://0.0.0.0:80"]) {
    assert.throws(() => origin(bad))
  }
})

test("PKCE registers a native client, opens again, accepts one pasted return and verifies the workspace", async () => {
  const f = fixture()
  assert.equal(f.grant.phase, "signed_out")
  await f.grant.start()
  assert.equal(f.grant.phase, "waiting")
  const url = new URL(f.links[0])
  assert.equal(url.pathname, "/oauth/authorize")
  assert.equal(url.searchParams.get("code_challenge_method"), "S256")
  assert.equal(url.searchParams.get("code_challenge"), challenge)
  assert.equal(url.searchParams.get("resource"), resource)
  assert.equal(url.searchParams.get("scope"), "agents:read")
  assert.equal(url.searchParams.get("state"), state)
  assert.deepEqual(f.requests[0].json.redirect_uris, [url.searchParams.get("redirect_uri")])
  assert.ok(!f.links[0].includes(verifier))
  f.grant.reopen()
  assert.equal(f.links[1], f.links[0])
  for (const bad of [callback.replace(state, "wrong"), callback.replace("?", "#"), callback + "&code=second",
    callback.replace("41234", "40000"), callback.replace("127.0.0.1", "localhost"), callback.replace("makesmores", "other")]) {
    await f.grant.accept(bad)
    assert.equal(f.grant.phase, "waiting")
  }
  assert.equal(f.requests.length, 1)
  await Promise.all([f.grant.accept(callback), f.grant.accept(callback)])
  assert.equal(f.grant.phase, "workspace")
  assert.equal(f.requests.length, 2)
  assert.equal(f.stopped(), 1)
  assert.equal(new URLSearchParams(f.requests[1].body).get("code_verifier"), verifier)
  assert.deepEqual([...f.vault.keys()], ["smore.oauth.smore-example"])
  assert.doesNotMatch(JSON.stringify(f.grant), /private-access|private-refresh/)
  await f.grant.choose("bad", f.api.tools)
  assert.equal(f.grant.phase, "workspace")
  await f.grant.choose(space, f.api.tools)
  assert.equal(f.grant.phase, "ready")
  assert.equal(f.requests[2].headers?.["X-Workspace-ID"], space)
  assert.equal(f.requests[2].headers?.Authorization, "Bearer private-access")
  f.grant.dispose()
  await f.grant.restore()
  assert.equal(f.grant.phase, "ready")
  assert.equal(f.grant.workspace, space)
  await f.grant.signOut()
  assert.equal(f.grant.phase, "signed_out")
  assert.equal(f.vault.size, 0)
  assert.equal(new URLSearchParams(f.requests.at(-1)?.body).get("token"), "private-refresh")
  await assert.rejects(() => f.api.tools(), is("signed_out"))
})

test("cancel, expiry, server denial and unavailable storage keep manual review private", async () => {
  const f = fixture()
  await f.grant.start()
  f.grant.cancel()
  f.browser(callback)
  assert.equal(f.grant.phase, "signed_out")
  await f.grant.start()
  f.expire()
  assert.equal(f.grant.phase, "expired")
  await f.grant.start()
  await f.grant.accept(callback.replace(`code=${code}`, "error=access_denied"))
  assert.equal(f.grant.phase, "signed_out")
  f.options.unavailable = true
  await f.grant.start()
  assert.equal(f.grant.phase, "error")
  assert.equal(f.vault.size, 0)
  assert.ok(f.requests.every(r => r.url.endsWith("/oauth/register")))
})

test("a missing or off-origin revocation endpoint uses Connections without disclosing tokens", async () => {
  const f = fixture()
  await f.ready()
  f.options.revocation = false
  await f.grant.signOut()
  assert.equal(f.vault.size, 0)
  assert.equal(f.links.at(-1), origin() + "/app/settings/connections")
  assert.match(f.grant.message, /revoke/)
  assert.ok(f.grant.message.includes(`MCP and API, remove ${spec.name}`))
  assert.ok(f.requests.every(r => r.url.startsWith(origin() + "/")))
})

test("wrong workspaces and missing required consent never enable calls or persist an unverified workspace", async () => {
  const f = fixture()
  await f.grant.start()
  await f.grant.accept(callback)
  f.options.forbidden = true
  await f.grant.choose(space, f.api.tools)
  assert.equal(f.grant.phase, "workspace")
  assert.equal(f.grant.workspace, "")
  assert.equal(JSON.parse([...f.vault.values()][0]).workspace, "")
  await assert.rejects(() => f.api.call("smore_list_agents", {}), is("signed_out"))
  assert.deepEqual(f.requests.filter(r => r.url === resource).map(r => r.json.method), ["tools/list"])
  assert.equal(f.requests.filter(r => r.body?.includes("grant_type=refresh_token")).length, 0)
  f.options.forbidden = false
  await f.grant.choose(space, f.api.tools)
  assert.equal(f.grant.phase, "ready")
  for (const scope of ["other:read", "research:read", "", "linkedin:outreach:read", [...readScopes, "other:read"].join(" ")]) {
    const partial = fixture(linkedin)
    partial.options.scope = scope
    await partial.grant.start()
    await partial.grant.accept(callback)
    await partial.grant.choose(space, partial.api.tools)
    assert.equal(partial.grant.phase, "error")
    assert.match(partial.grant.message, /approve the required access/)
    assert.equal(partial.grant.workspace, "")
    assert.deepEqual(partial.grant.scopes, [])
    assert.equal(partial.vault.size, 0)
    assert.ok(partial.requests.every(r => r.url !== resource))
  }
})

test("the approved workspace must pass the normal verification before it is saved", async () => {
  const f = fixture(linkedin)
  f.options.scope = readScopes.join(" ")
  await f.grant.start()
  await f.grant.accept(callback)
  const fetch = f.http.FetchAsync
  const listing = { connections: [], connect_url: `${origin()}/app/settings?workspace_id=${space}&platform=linkedin` }
  const lookups: HttpRequest[] = []
  Object.assign(f.http, { async FetchAsync(req: HttpRequest) {
    if (req.json?.method !== "tools/call") return fetch(req)
    lookups.push(req)
    return { ok: true, ...success(req.json, { content: [{ type: "text", text: JSON.stringify(listing) }] }) }
  } })
  f.options.forbidden = true
  await f.grant.discover(linkedInWorkspace, f.api.tools)
  assert.equal(f.grant.phase, "workspace")
  assert.equal(f.grant.workspace, "")
  assert.equal(JSON.parse([...f.vault.values()][0]).workspace, "")
  assert.equal(f.requests.at(-1)?.headers?.["X-Workspace-ID"], space)
  f.options.forbidden = false
  await f.grant.discover(linkedInWorkspace, f.api.tools)
  assert.equal(f.grant.phase, "ready")
  assert.equal(lookups.length, 2)
  for (const req of lookups) {
    assert.deepEqual(req.json.params, { name: "smore_list_linkedin_connections", arguments: {} })
    assert.equal(req.headers?.["X-Workspace-ID"], undefined)
  }
  assert.equal(f.grant.readOnly, true)
  assert.equal(JSON.parse([...f.vault.values()][0]).workspace, space)
})

test("a channel without an authorized discovery tool cannot start a workspace lookup", async () => {
  for (const workspaceDiscovery of [undefined, { ...linkedin.workspaceDiscovery, scope: "research:read" },
    { ...linkedin.workspaceDiscovery, tool: "smore_submit_linkedin_message" }]) {
    const f = fixture({ ...linkedin, workspaceDiscovery })
    f.options.scope = readScopes.join(" ")
    await f.grant.start()
    await f.grant.accept(callback)
    assert.equal(f.grant.canDiscover, false)
    await f.grant.discover(linkedInWorkspace, f.api.tools)
    assert.equal(f.grant.phase, "workspace")
    assert.equal(f.grant.workspace, "")
    assert.ok(f.requests.every(r => r.url !== resource))
  }
})

test("a workspace lookup cannot complete after sign-out or run for a Camp account", async () => {
  const f = fixture(linkedin)
  await f.grant.start()
  await f.grant.accept(callback)
  const fetch = f.http.FetchAsync
  const gate = Promise.withResolvers<void>()
  let calls = 0
  Object.assign(f.http, { async FetchAsync(req: HttpRequest) {
    if (req.url !== resource) return fetch(req)
    calls++
    await gate.promise
    return { ok: true, ...success(req.json, { structuredContent: { connections: [],
      connect_url: `${origin()}/app/settings?platform=linkedin&workspace_id=${space}` } }) }
  } })
  const pending = f.grant.discover(linkedInWorkspace, f.api.tools)
  await f.grant.discover(linkedInWorkspace, f.api.tools)
  await assert.rejects(f.api.tools(), is("signed_out"))
  await f.grant.signOut()
  gate.resolve()
  await pending
  assert.equal(calls, 1)
  assert.equal(f.grant.phase, "signed_out")
  assert.equal(f.vault.size, 0)
  const camp = fixture(linkedin, () => ({ profile: "test", workspaceId: space }))
  await camp.grant.start()
  await camp.grant.accept(callback)
  await camp.grant.discover(linkedInWorkspace, camp.api.tools)
  assert.equal(camp.grant.phase, "workspace")
  assert.equal(camp.requests.filter(r => r.url === resource).length, 0)
})

test("full consent can yield a partial grant with just the advertised and authorized tools", async () => {
  const f = fixture(linkedin)
  f.options.scope = [...readScopes, "linkedin:outreach:send", "linkedin:automation:write"].join(" ")
  f.options.listed.push("smore_apply_linkedin_automation", "smore_sync_linkedin_activity")
  await f.ready()
  assert.equal(new URL(f.links[0]).searchParams.get("scope"), linkedin.scopes.join(" "))
  assert.ok(linkedin.scopes.includes("research:read"))
  assert.equal(f.grant.limited, true)
  f.grant.scopes.push("linkedin:automation:approve")
  assert.deepEqual(f.grant.scopes, f.options.scope.split(" "))
  assert.deepEqual((await f.api.tools()).map(entry => entry.name), ["smore_list_linkedin_connections", "smore_sync_linkedin_activity"])
  await assert.rejects(() => f.api.call("smore_apply_linkedin_automation", {}), is("missing_scope"))
  await assert.rejects(() => f.api.call("smore_refresh_linkedin_inbox", {}), is("missing_scope"))
  assert.ok(f.requests.every(request => request.json?.method !== "tools/call"))
  f.grant.dispose()
  await f.grant.restore()
  assert.equal(f.grant.phase, "ready")
  assert.equal(f.grant.limited, true)
  f.options.reject = true
  await f.api.call("smore_list_linkedin_connections", {})
  assert.equal(f.grant.limited, true)
  assert.equal(f.requests.filter(r => r.body?.includes("grant_type=refresh_token")).length, 1)
  assert.deepEqual(f.grant.scopes, f.options.scope.split(" "))
  assert.doesNotMatch(JSON.stringify(f.grant), /private-access|private-refresh|new-access|new-refresh/)
})

test("sign-in requests all permissions on retry after a refusal and never asks for an empty scope", async () => {
  const f = fixture(linkedin)
  await f.grant.start()
  await f.grant.accept(callback.replace(`code=${code}`, "error=invalid_scope"))
  assert.equal(f.grant.phase, "signed_out")
  assert.match(f.grant.message, /S’more admin/)
  assert.doesNotMatch(f.grant.message, /Read-only sign-in/)
  assert.equal(f.links.length, 1)
  assert.equal(f.requests.length, 1)
  await f.grant.start()
  assert.equal(new URL(f.links[0]).searchParams.get("scope"), linkedin.scopes.join(" "))
  assert.equal(new URL(f.links[1]).searchParams.get("scope"), linkedin.scopes.join(" "))
  f.options.scope = readScopes.join(" ")
  await f.grant.accept(callback)
  await f.grant.choose(space, f.api.tools)
  assert.equal(f.grant.phase, "ready")
  assert.equal(f.grant.limited, true)
  assert.deepEqual(f.grant.scopes, readScopes)
  const empty = fixture({ ...linkedin, scopes: [] })
  await empty.grant.start()
  assert.equal(empty.grant.phase, "error")
  assert.equal(empty.requests.length, 0)
  assert.equal(empty.links.length, 0)
})

test("sign-in rejects unrequested permissions and workspace checks cannot dispatch a tool", async () => {
  const f = fixture(linkedin)
  f.options.scope = [...linkedin.scopes, "admin:write"].join(" ")
  await f.grant.start()
  await f.grant.accept(callback)
  assert.equal(f.grant.phase, "error")
  assert.equal(f.vault.size, 0)
  assert.deepEqual(f.grant.scopes, [])
  f.options.scope = linkedin.scopes.join(" ")
  await f.grant.start()
  await f.grant.accept(callback)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const choosing = f.grant.choose(space, async () => { await f.api.tools(); await gate })
  await assert.rejects(() => f.api.call("smore_list_linkedin_connections", {}), is("signed_out"))
  assert.ok(f.requests.every(request => request.json?.method !== "tools/call"))
  release()
  await choosing
  assert.equal(f.grant.phase, "ready")
  assert.equal(f.grant.limited, false)
  await f.api.call("smore_list_linkedin_connections", {})
  assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 1)
})

test("discovery and LinkedIn writing require their own permissions even when an extra tool is advertised", async () => {
  const research = "smore_lookup_people_search"
  const drafts = ["smore_draft_linkedin_message", "smore_get_draft", "smore_choose_draft"]
  for (const optional of ["", "research:read", "linkedin:automation:write", "linkedin:outreach:send"]) {
    const f = fixture(linkedin)
    f.options.scope = [...readScopes, optional].filter(Boolean).join(" ")
    f.options.listed.push(research, ...drafts)
    await f.ready()
    const allowed = optional === "research:read" ? [research] : optional ? drafts : []
    assert.deepEqual((await f.api.tools()).map(t => t.name), ["smore_list_linkedin_connections", ...allowed])
    for (const name of [research, ...drafts]) {
      if (!allowed.includes(name)) await assert.rejects(f.api.call(name, {}), is("missing_scope"))
    }
    assert.ok(f.requests.every(r => r.json?.method !== "tools/call"))
  }
})

test("a stored grant missing required access cannot restore a ready workspace", async () => {
  const f = fixture(linkedin)
  await f.ready()
  f.grant.dispose()
  const key = "smore.oauth.smore-linkedin"
  f.vault.set(key, JSON.stringify({ ...JSON.parse(f.vault.get(key)!), scopes: ["research:read"] }))
  await f.grant.restore()
  assert.equal(f.grant.phase, "expired")
  assert.equal(f.grant.workspace, "")
  assert.equal(f.vault.size, 0)
  await assert.rejects(() => f.api.tools(), is("signed_out"))
})

test("Camp access follows one verified profile and workspace through consent, refresh and restore", async () => {
  const first = { workspaceId: space, profile: "first" }
  let camp: CampAccount | null | undefined = null
  const f = fixture(linkedin, () => camp)
  await f.grant.start()
  assert.equal(f.requests.length, 0)
  camp = first
  f.grant.rebind()
  await f.grant.start()
  await f.grant.accept(callback)
  await f.grant.choose("33333333-2222-3333-4444-555555555555", f.api.tools)
  assert.equal(f.grant.phase, "workspace")
  assert.equal(f.requests.filter(r => r.url === resource).length, 0)
  await f.grant.choose(space, f.api.tools)
  f.options.reject = true
  await f.api.call("smore_list_linkedin_connections", {})
  assert.equal(f.requests.at(-1)?.headers?.Authorization, "Bearer new-access")
  const total = f.requests.length
  for (const next of [null, { ...first, profile: "second" }, undefined, { ...first, workspaceId: "other" }]) {
    camp = next
    f.grant.rebind()
    await f.grant.restore()
    assert.equal(f.grant.phase, "signed_out")
    assert.equal(f.grant.workspace, "")
    await assert.rejects(() => f.api.tools(), is("signed_out"))
  }
  assert.equal(f.requests.length, total)
  camp = first
  f.grant.rebind()
  await f.grant.restore()
  assert.equal(f.grant.phase, "ready")
  await f.api.call("smore_list_linkedin_connections", {})
  assert.equal(f.requests.at(-1)?.headers?.Authorization, "Bearer new-access")
})

test("Camp account changes during browser approval or refresh cannot finish or replay a request", async () => {
  let camp = { profile: "first", workspaceId: space }
  const f = fixture(linkedin, () => camp)
  await f.grant.start()
  const finishing = f.grant.accept(callback)
  camp = { ...camp, profile: "second" }
  f.grant.rebind()
  await finishing
  assert.equal(f.grant.phase, "signed_out")
  assert.equal(f.vault.size, 0)
  await f.ready()
  f.options.reject = true
  const set = f.secrets.SetAsync
  f.secrets.SetAsync = (key, value) => {
    camp = { ...camp, profile: "third" }
    f.grant.rebind()
    return set(key, value)
  }
  await assert.rejects(f.api.call("smore_list_linkedin_connections", {}), is("signed_out"))
  await f.grant.restore()
  assert.equal(f.grant.phase, "signed_out")
  assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 1)
})

test("a scope change on refresh cannot widen access or replay a request with changed consent", async () => {
  for (const scopes of [[readScopes.join(" "), linkedin.scopes.join(" ")], [linkedin.scopes.join(" "), readScopes.join(" ")]]) {
    const f = fixture(linkedin)
    f.options.scope = scopes[0]
    await f.ready()
    f.options.scope = scopes[1]
    f.options.reject = true
    await assert.rejects(() => f.api.call("smore_list_linkedin_connections", {}, "approved"), is("signed_out"))
    assert.equal(f.grant.phase, "expired")
    assert.equal(f.vault.size, 0)
    assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 1)
  }
})

test("cancelling during a slow keychain write removes the late credential", async () => {
  const f = fixture()
  await f.grant.start()
  let release!: () => void
  let writing!: () => void
  const started = new Promise<void>(resolve => { writing = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const set = f.secrets.SetAsync
  f.secrets.SetAsync = async (key, value) => {
    writing()
    await gate
    return set(key, value)
  }
  const finishing = f.grant.accept(callback)
  await started
  const cancelled = f.grant.cancel()
  release()
  await Promise.all([finishing, cancelled])
  assert.equal(f.grant.phase, "signed_out")
  assert.equal(f.vault.size, 0)
  await f.grant.restore()
  assert.equal(f.grant.workspace, "")
  assert.equal(f.grant.phase, "signed_out")
})

test("a failed keychain deletion remains visible and can be retried without restoring a token", async () => {
  const f = fixture()
  await f.ready()
  f.options.unavailable = true
  await f.grant.signOut()
  assert.equal(f.grant.phase, "error")
  assert.equal(f.grant.removalFailed, true)
  assert.equal(f.vault.size, 1)
  f.options.unavailable = false
  await f.grant.restore()
  await f.grant.start()
  assert.equal(f.grant.phase, "error")
  await assert.rejects(() => f.api.tools(), is("signed_out"))
  await f.grant.signOut()
  assert.equal(f.grant.removalFailed, false)
  assert.equal(f.grant.phase, "signed_out")
  assert.equal(f.vault.size, 0)
})

test("switching sessions during refresh prevents the original request from being replayed", async () => {
  const f = fixture()
  await f.ready()
  let current = true
  const api = Contract(spec, Transport(f.grant, () => current))
  await api.tools()
  const set = f.secrets.SetAsync
  f.secrets.SetAsync = (key, value) => {
    current = false
    return set(key, value)
  }
  f.options.reject = true
  await assert.rejects(() => api.call("smore_list_agents", {}, "one"), is("signed_out"))
  assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 1)
  assert.equal(f.grant.phase, "ready")
  await assert.rejects(() => api.call("smore_list_agents", {}, "two"), is("signed_out"))
  assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 1)
})

test("concurrent 401s share one refresh and preserve request IDs and idempotency keys", async () => {
  const f = fixture()
  await f.ready()
  f.options.reject = true
  await Promise.all(["a", "b"].map(key => f.api.call("smore_list_agents", {}, key)))
  const attempts = f.requests.filter(r => r.json?.method === "tools/call")
  assert.equal(attempts.length, 4)
  assert.equal(f.requests.filter(r => r.body?.includes("grant_type=refresh_token")).length, 1)
  for (const key of ["a", "b"]) {
    const pair = attempts.filter(r => r.headers?.["Idempotency-Key"] === key)
    assert.equal(pair.length, 2)
    assert.deepEqual(pair[0].json, pair[1].json)
    assert.equal(pair[1].headers?.Authorization, "Bearer new-access")
    assert.equal(pair[1].timeout, 30)
  }
  assert.doesNotMatch(JSON.stringify([...f.vault.values()]), /private-refresh/)
  f.options.forbidden = true
  await assert.rejects(() => f.api.call("smore_list_agents", {}), is("signed_out"))
  assert.equal(f.grant.phase, "expired")
  assert.equal(f.vault.size, 0)
  assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 6)
})

test("the approved arguments stay fixed across discovery and a single authenticated retry", async () => {
  const f = fixture(linkedin)
  f.options.listed.push("smore_submit_linkedin_message")
  await f.ready()
  f.options.reject = true
  f.options.scope = [...linkedin.scopes].reverse().join(" ")
  const args = { body: "Approved text", idempotency_key: "approval-1" }
  const request = f.api.call("smore_submit_linkedin_message", args, args.idempotency_key)
  args.body = "Changed after approval"
  await request
  const calls = f.requests.filter(r => r.json?.method === "tools/call")
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.deepEqual(call.json.params.arguments, { body: "Approved text", idempotency_key: "approval-1" })
    assert.equal(call.headers?.["Idempotency-Key"], "approval-1")
  }
})

test("a refused refresh expires locally without replaying the call", async () => {
  const f = fixture()
  await f.ready()
  f.options.reject = true
  f.options.refresh = false
  await assert.rejects(() => f.api.call("smore_list_agents", {}), is("signed_out"))
  assert.equal(f.grant.phase, "expired")
  assert.equal(f.requests.filter(r => r.json?.method === "tools/call").length, 1)
})

function session(post: (request: RpcRequest) => Result): Session {
  return { workspace: space, scopes: spec.scopes, revision: 1, post: async request => post(request) }
}

test("tool discovery follows cursors, checks scopes and capabilities, and caches per grant", async () => {
  const requests: RpcRequest[] = []
  const grant = { ...session(request => {
    requests.push(request)
    if (request.method === "tools/call") return success(request, { content: [{ type: "text", text: '{"answer":3}' }] })
    return success(request, request.params.cursor ? { tools: [
      { name: "live_search", inputSchema: { type: "object", required: ["query"] } },
    ] } : { ...list, nextCursor: "page2" })
  }) }
  const api = Contract(spec, Transport(grant))
  await Promise.all([api.tools(), api.tools()])
  assert.equal(requests.length, 2)
  assert.deepEqual(await api.call("live_search", { query: "sample" }), { answer: 3 })
  assert.deepEqual(requests[2].params, { name: "live_search", arguments: { query: "sample" } })
  await assert.rejects(() => api.call("live_search", {}), is("invalid_response"))
  await assert.rejects(() => api.call("unlisted", {}), is("missing_scope"))
  assert.equal(requests.length, 3)
  grant.revision++
  await api.tools()
  assert.equal(requests.length, 5)
  const missing = Contract({ ...spec, requiredTools: ["absent"] }, Transport(grant))
  await assert.rejects(() => missing.call("live_search", { query: "q" }), is("missing_scope"))
  grant.revision++
  grant.scopes = []
  await assert.rejects(() => api.tools(), is("missing_scope"))
  assert.equal(requests.filter(r => r.method === "tools/call").length, 1)
})

test("discovery reads every page, rejects cycles and retries a failed discovery from the beginning", async () => {
  const cursors: unknown[] = []
  let cycle = true
  const api = Contract(spec, Transport(session(request => {
    const cursor = request.params.cursor
    cursors.push(cursor)
    if (cycle) return success(request, { tools: [], nextCursor: cursor === "a" ? "b" : "a" })
    const page = Number(cursor ?? 0)
    return success(request, page === 130 ? list : { tools: [tool(`lookup_${page}`)], nextCursor: String(page + 1) })
  })))
  await assert.rejects(() => api.tools(), is("invalid_response"))
  assert.deepEqual(cursors, [undefined, "a", "b"])
  cycle = false
  const available = await api.tools()
  assert.equal(available.length, 131)
  assert.equal(available.at(-1)?.name, "smore_list_agents")
  assert.equal(cursors[3], undefined)
  assert.equal(cursors.at(-1), "130")
  assert.equal(await api.tools(), available)
  assert.equal(cursors.length, 134)
})

test("optional tools remain absent until granted and a stale session cannot use cached discovery", async () => {
  let active = true
  let reads = 0
  const grant = { ...session(request => {
    reads++
    return success(request, { tools: [...linkedin.requiredTools, "smore_apply_linkedin_automation"].map(tool) })
  }), scopes: readScopes }
  const api = Contract(linkedin, Transport(grant, () => active))
  assert.deepEqual((await api.tools()).map(entry => entry.name), linkedin.requiredTools)
  await assert.rejects(() => api.call("smore_apply_linkedin_automation", {}), is("missing_scope"))
  assert.equal(reads, 1)
  active = false
  await assert.rejects(() => api.tools(), is("signed_out"))
  await assert.rejects(() => api.call("smore_list_linkedin_connections", {}), is("signed_out"))
  assert.equal(reads, 1)
  active = true
  grant.scopes = linkedin.scopes
  assert.equal((await api.tools()).length, 2)
  assert.equal(reads, 2)
  grant.scopes = linkedin.optionalScopes
  await assert.rejects(() => api.tools(), is("missing_scope"))
  assert.equal(reads, 2)
})

test("a workspace change during discovery prevents both pagination and dispatch", async () => {
  const requests: RpcRequest[] = []
  const grant = { ...session(request => {
    requests.push(request)
    grant.workspace = "99999999-2222-3333-4444-555555555555"
    return success(request, { ...list, nextCursor: "more" })
  }) }
  const api = Contract(spec, Transport(grant))
  await assert.rejects(() => api.call("smore_list_agents", {}), is("signed_out"))
  assert.deepEqual(requests.map(request => request.method), ["tools/list"])
})

test("RPC envelopes, tool results and HTTP errors produce fixed, plain messages", async () => {
  for (const [status, code] of [[401, "signed_out"], [402, "credits_exhausted"], [403, "account_forbidden"], [404, "not_found"],
    [429, "rate_limited"], [503, "offline"], [0, "offline"]] as const) {
    const api = Contract(spec, Transport(session(() => ({ status }))))
    await assert.rejects(() => api.tools(), is(code))
  }
  assert.equal(refusal({ code: "insufficient_scope" }).code, "insufficient_scope")
  assert.equal(refusal({ data: { code: "credits_exhausted" } }).code, "credits_exhausted")
  for (const [result, expected] of [
    [{ isError: true, content: [{ type: "text", text: "account_forbidden: sensitive provider details" }] }, "account_forbidden"],
    [{ isError: true, structuredContent: { code: "rate_limited" } }, "rate_limited"],
    [{ isError: true, structuredContent: { code: "credits_required", reason: "key_cap", message: "sensitive" } }, "credits_exhausted"],
    [{ isError: true, content: [{ type: "text", text: "credits_required: sensitive" }] }, "credits_exhausted"],
    [{ isError: true, content: [{ type: "text", text: "charge_pending: sensitive" }] }, "charge_pending"],
    [{ isError: true, content: [{ type: "text", text: "admin_required: sensitive" }] }, "account_forbidden"],
    [{ isError: true, content: [{ type: "text", text: "team_member_not_allowed: sensitive" }] }, "account_forbidden"],
    [{ isError: true, content: [{ type: "text", text: "account_read_budget: sensitive" }] }, "rate_limited"],
    [{ isError: true, content: [{ type: "text", text: "provider_rate_limited: sensitive" }] }, "rate_limited"],
    [{ isError: true, content: [{ type: "text", text: "posting_context_timeout: sensitive" }] }, "offline"],
    [{ isError: true, content: [{ type: "text", text: "credits_unavailable: sensitive" }] }, "offline"],
    [{ isError: true, content: [{ type: "text", text: "lookup_unavailable: sensitive" }] }, "offline"],
    [{ content: [] }, "invalid_response"],
  ] as const) {
    const api = Contract(spec, Transport(session(r => success(r, r.method === "tools/list" ? list : result))))
    await assert.rejects(() => api.call("smore_list_agents", {}), (e: Error) => is(expected)(e) && !e.message.includes("sensitive"))
  }
  const bad = Contract(spec, Transport(session(() => ({ status: 200, json: { jsonrpc: "2.0", id: 99, result: list } }))))
  await assert.rejects(() => bad.tools(), is("invalid_response"))
  const rpc = Contract(spec, Transport(session(r => ({ status: 200, json: {
    id: r.id, jsonrpc: "2.0", error: { code: -32000, data: { code: "insufficient_scope" } },
  } }))))
  await assert.rejects(() => rpc.tools(), is("insufficient_scope"))
})

test("LinkedIn refusals keep each service code and give the same safe guidance for structured and text errors", async () => {
  for (const [service, guidance] of [
    ["duplicate_reply", /already submitted/i],
    ["additional_message_unanswered", /wait for the person to reply/i],
    ["outside_window", /working hours/i],
    ["weekly_invitation_limit", /weekly invitation limit/i],
    ["insufficient_scope", /sign in again/i],
    ["ended_approval", /renew/i],
    ["send_unknown", /check the original/i],
    ["activity_conflict", /refresh/i],
    ["sender_paused", /paused batch/i],
    ["provider_cooldown", /next scheduled check/i],
    ["manual_daily_limit", /refresh allowance/i],
    ["tracking_disabled", /turn on LinkedIn monitoring/i],
    ["reauthorization_required", /reconnect/i],
  ] as const) {
    const sensitive = "sensitive account data https://example.net/private"
    const detail = { code: service, message: sensitive }
    const message = refusal(detail).message
    assert.match(message, guidance)
    assert.doesNotMatch(message, /sensitive|example\.net|private/)
    for (const result of [
      { isError: true, structuredContent: detail },
      { isError: true, structuredContent: { error: detail } },
      { isError: true, structuredContent: { extra: sensitive }, content: [{ type: "text", text: `${service}: ${sensitive}` }] },
      { isError: true, content: [{ type: "text", text: JSON.stringify(detail) }] },
    ]) {
      const api = Contract(spec, Transport(session(r => success(r, r.method === "tools/list" ? list : result))))
      await assert.rejects(() => api.call("smore_list_agents", {}), (error: unknown) =>
        error instanceof Refusal && error.code === service && error.message === message && !JSON.stringify(error).includes(sensitive))
    }
    assert.equal(refusal({ status: 403, data: { error: { code: -32000, data: detail } } }).code, service)
    assert.equal(refusal(new Error(`${service}: ${sensitive}`)).message, message)
  }
})

test("a follow-up refusal takes precedence over its activity conflict envelope", async () => {
  const reason = "additional_message_unanswered"
  const message = `LinkedIn activity changed; refresh before approving. Reasons: ${reason}.`
  for (const detail of [
    { code: "activity_conflict", reasons: [reason] },
    { code: "activity_conflict", details: { reasons: [reason] } },
    { code: "activity_conflict", message },
    `activity_conflict: ${message}`,
  ]) {
    assert.equal(refusal(detail).code, reason)
    assert.doesNotMatch(refusal(detail).message, /Reasons:|activity_conflict/)
  }
  const blocked = Contract(spec, Transport(session(r => success(r, r.method === "tools/list" ? list :
    { isError: true, structuredContent: { code: "activity_conflict", reasons: [reason] } }))))
  await assert.rejects(() => blocked.call("smore_list_agents", {}), is(reason))
})

test("HTTP challenges and plain error bodies are normalized without forwarding service details", async () => {
  for (const response of [
    { status: 403, headers: { "www-authenticate": 'Bearer error="insufficient_scope", scope="sensitive"' } },
    { status: 403, headers: { "WWW-Authenticate": 'Bearer error="insufficient_scope"' } },
    { status: 403, json: { error: "insufficient_scope", error_description: "sensitive" } },
    { status: 403, text: "insufficient_scope: sensitive" },
  ] as Result[]) {
    const api = Contract(spec, Transport(session(() => response)))
    await assert.rejects(() => api.tools(), (error: Error) => is("insufficient_scope")(error) && !error.message.includes("sensitive"))
  }
  const malformed: Record<string, unknown> = { code: "__proto__", message: "sensitive" }
  malformed.data = malformed
  for (const detail of [malformed, { code: "constructor", error: { code: "toString" } }, "sensitive: duplicate_reply", "{sensitive"]) {
    assert.equal(refusal(detail).code, "invalid_response")
    assert.doesNotMatch(refusal(detail).message, /sensitive|duplicate_reply|__proto__/)
  }
})

test("receipt polling is bounded, stops on a final answer and observes session changes", async () => {
  let reads = 0
  const waits: number[] = []
  const answer = await pollReceipt(async () => ({ state: ++reads === 3 ? "sent" : "submitted" }),
    async n => waits.push(n), () => true)
  assert.equal(answer.state, "sent")
  assert.deepEqual(waits, [2, 4])
  let current = true
  await pollReceipt(async () => { reads++; return { state: "checking" } }, async () => { current = false }, () => current)
  assert.equal(reads, 4)
  await pollReceipt(async () => { reads++; return { state: "checking" } }, async () => {}, () => true)
  assert.equal(reads, 8)
})
