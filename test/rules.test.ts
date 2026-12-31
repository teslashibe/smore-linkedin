import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, existsSync, linkSync, mkdirSync as make, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync as write } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { blueprint } from "../gui/blueprint.ts"
import { citedSignal, senderPeople } from "../gui/adapter.ts"
import { OllieFolder } from "../gui/core/ollieFolder.ts"
import { blank, validFile, type Queue } from "../gui/core/queue.ts"
import { chatTools } from "../gui/core/evidence.ts"
import { campaignRows, periods, meetings, personStatus, sharedPersonFields, type Person } from "../gui/core/dashboard.ts"
import { DashboardCache } from "../gui/core/dashboardCache.ts"

const checkout = resolve(import.meta.dirname, "..")
const read = (file: string) => readFileSync(file, "utf8")
const mkdirSync = (path: string, options?: { recursive: true }) => make(path, { ...options, mode: 0o700 })
const writeFileSync = (path: string, content: string) => write(path, content, { mode: 0o600 })
const python = { async RunAsync(spec: ProcessSpec) {
  assert.equal(spec.program, "openwork-python")
  const result = spawnSync(process.env.PYTHON312 || "python3", spec.args ?? [], {
    input: spec.stdin, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  })
  return { ok: result.status === 0, stdout: result.stdout }
} } as ProcessService

test("the member folder preserves other workspaces across multi-part reads and refuses stale windows, moved folders and links", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ollie-folder-")))
  const dir = join(root, "Team", "Ollie")
  const local = join(dir, ".opencode")
  const file = join(local, "smore-linkedin-icp.json")
  mkdirSync(dir, { recursive: true })
  let live = true
  const open = (key: string) => OllieFolder(python, dir, key, () => live, (v, k) => validFile(v, k, citedSignal))
  const icp = { connection_id: "one", icp: "Designer", signals: ["hiring"], sequence_preferences: "No follow-up" }
  try {
    const first = open("a"), stale = open("a")
    assert.equal(await first.read("icp", null), null)
    assert.equal(await stale.read("icp", null), null)
    await first.write("icp", icp)
    assert.equal(statSync(local).mode & 0o777, 0o700)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    await assert.rejects(stale.write("icp", { ...icp, connection_id: "two" }))
    const second = open("b")
    assert.equal(await second.read("icp", null), null)
    const big = { ...icp, icp: "🦦".repeat(540000) }
    await second.write("icp", big)
    assert.deepEqual(await open("b").read("icp", null), big)
    assert.deepEqual(await open("a").read("icp", null), icp)
    await assert.rejects(first.write("icp", icp))
    const original = read(file)
    renameSync(local, join(dir, "previous"))
    mkdirSync(local)
    writeFileSync(file, original)
    await assert.rejects(second.write("icp", icp))
    rmSync(file)
    symlinkSync(join(dir, "previous", "smore-linkedin-icp.json"), file)
    await assert.rejects(open("a").read("icp", null))
    rmSync(file)
    linkSync(join(dir, "previous", "smore-linkedin-icp.json"), file)
    await assert.rejects(open("a").read("icp", null))
    assert.deepEqual(read(file), original)
    live = false
    await assert.rejects(open("b").read("queue", blank()), /Session changed/)
  } finally { rmSync(root, { force: true, recursive: true }) }
})

type Widget = { kind: string; key?: string; text?: string; label?: string; value?: string; selected?: boolean; items?: { id: string }[]; disabled?: boolean;
  count?: number; rowKey?: (i: number) => string; renderRow?: (i: number) => Widget
  checked?: boolean; editor?: Editor; children?: Widget[]; onPress?: () => void; onChange?: (event: { value: string }) => void }
export const widgets = new Proxy({}, { get: (_, kind) => (a: string | object, b?: Widget[]) =>
  ({ kind, ...(typeof a === "string" ? { text: a } : a), children: Array.isArray(b) ? b.filter(Boolean) : [] }) })
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

async function loadPanel() {
  const load = async () => (await import("../gui/init.ts")).default as unknown as (ctx: WindowContext) => void
  if (process.versions.bun) {
    const { mock } = await import("bun:test")
    mock.module("@opencode/plugin", () => ({ default: { defineWindow: (setup: unknown) => setup } }))
    mock.module("@opencode/ui", () => ({ default: widgets }))
    try { return await load() } finally { mock.restore() }
  }
  const { registerHooks } = await import("node:module")
  const gui = new URL("../gui/", import.meta.url).href
  const mocks = new Map([
    ["@opencode/plugin", "export default { defineWindow: setup => setup }"],
    ["@opencode/ui", `export { widgets as default } from ${JSON.stringify(import.meta.url)}`],
  ])
  const hooks = registerHooks({
    resolve(id, options, next) {
      if (options.parentURL?.startsWith(gui)) {
        const source = mocks.get(id)
        if (source) return next("data:text/javascript," + encodeURIComponent(source), options)
        if (/^\.\.?\/.*\/?[\w-]+$/.test(id) && !id.endsWith(".ts")) return next(id + ".ts", options)
      }
      return next(id, options)
    },
  })
  try { return await load() } finally { hooks.deregister() }
}

test("the package, panel and Ollie agree on the LinkedIn identity and face", () => {
  const panel = JSON.parse(execFileSync(process.env.PYTHON312 || "python3", ["-I", "-B", "-c",
    "import json, sys, tomllib; print(json.dumps(tomllib.load(sys.stdin.buffer)))"],
  { input: read(join(checkout, "gui/plugin.toml")), encoding: "utf8" }))
  const pkg = JSON.parse(read(join(checkout, "package.json")))
  const { id } = panel
  assert.equal(pkg.name, id)
  assert.equal(pkg.version, panel.version)
  assert.equal(pkg.exports["./gui-experimental"], "./gui/plugin.toml")
  assert.equal(panel.entry, "init.ts")
  assert.equal(id, "smore-linkedin")
  assert.equal(panel.name, "S’more LinkedIn")
  assert.equal(blueprint.id, id)
  assert.equal(blueprint.name, panel.name)
  assert.equal(blueprint.role, "LinkedIn outreach")
  assert.equal(blueprint.slash, "/smore-linkedin")
  assert.equal(blueprint.shortcut, "alt+shift+l")
  const { faceSvg, line, says, jobs, ...identity } = blueprint.teammate
  assert.deepEqual(identity, {
    id: "ollie", pluginId: id, name: "Ollie", role: blueprint.role,
    panelId: `${id}:main`, slash: blueprint.slash, requiresSmoreAuth: true,
  })
  assert.equal(faceSvg, read(join(checkout, "gui/icons/face.svg")))
  assert.ok(faceSvg.length <= 16384)
  assert.ok(faceSvg.includes('viewBox="0 0 24 24"'))
  assert.doesNotMatch(faceSvg, /<(?!(?:\/?(?:svg|g)|rect|circle|ellipse|polygon|path)\b)|&|url\(|\s(?:on\w+|style|href)=/i)
  assert.deepEqual(jobs.map(job => [job.id, job.title]), [["signal-hunt", "Signal hunt"], ["inbox-check", "Inbox check"]])
  for (const text of [line, says, ...jobs.map(job => job.line)]) assert.match(text, /^[^\x00-\x1f]{1,160}$/)
  for (const job of jobs) {
    assert.deepEqual(Object.keys(job).sort(), ["choices", "id", "line", "prompt", "title"])
    assert.match(job.prompt, /^[^\x00-\x1f]{1,512}$/)
    assert.deepEqual([...job.choices].sort(), ["hourly", "twice", "wd-0900"])
  }
})

test("limited consent keeps the LinkedIn read views and needs only sender discovery at sign-in", () => {
  const reads = ["linkedin:outreach:read", "linkedin:activity:read", "linkedin:inbox:read"]
  const optional = ["linkedin:outreach:send", "linkedin:outreach:cancel", "linkedin:automation:write",
    "linkedin:automation:approve", "outbound:lists:read", "research:read"]
  assert.deepEqual([...blueprint.scopes].sort(), [...reads, ...optional].sort())
  assert.deepEqual([...blueprint.optionalScopes].sort(), optional.sort())
  assert.deepEqual(blueprint.requiredTools, ["smore_list_linkedin_connections"])
  assert.ok(blueprint.toolScopes.smore_apply_linkedin_automation.includes("linkedin:automation:approve"))
  assert.ok(blueprint.toolScopes.smore_submit_linkedin_message.includes("linkedin:outreach:send"))
  assert.ok(blueprint.toolScopes.smore_append_linkedin_campaign.includes("linkedin:automation:write"))
})

test("the signed-out plugin registers its panel, both shortcuts and a disposable Ollie badge", async () => {
  const events: unknown[] = []
  const commands: CommandSpec[] = []
  const panels: PanelSpec[] = []
  const cleanup: (() => void)[] = []
  const callbacks: (() => void)[] = []
  const reconnect = () => callbacks.forEach(fn => fn())
  const team = {
    register(value: unknown) { events.push(value); return "handle" },
    setBadge(handle: string, count: number) { events.push([handle, count]); return true },
    unregister(handle: string) { events.push(handle); return true },
  }
  const services: Record<string, unknown> = {
    Contracts: { Use: (name: string) => ({
      Get: () => name === "camp.teammates" ? team : null, Generation: () => 1,
      Changed: { Connect(fn: () => void) {
        if (name === "camp.teammates") callbacks.push(fn)
        return { Disconnect() { events.push("disconnected") } }
      } },
    }) },
    Sessions: { Routed: () => null, RoutedChanged: { Connect() {} } },
    Layout: { PanelState: () => "closed" },
    App: { PluginDataDir: () => "/private/plugin-data/smore-linkedin" },
    Server: { IsLocal: () => true },
    Secrets: { Available: () => true, GetAsync: async () => null },
  }
  const ctx = {
    GetService: (name: string) => services[name],
    CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    CreateEditor: () => ({ Text: () => "", SetText() {}, Blur() {}, Changed: { Connect: () => ({ Disconnect() {} }) }, KeyPressed: { Connect: () => ({ Disconnect() {} }) } }),
    AddPanel: (panel: PanelSpec) => panels.push(panel),
    AddCommand: (command: CommandSpec) => commands.push(command),
    AddSlot() {},
    Disposing: { Connect: (fn: () => void) => cleanup.push(fn) },
  } as unknown as WindowContext
  try {
    const setup = await loadPanel()
    setup(ctx)
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.deepEqual(panels.map(panel => `${blueprint.id}:${panel.id}`), [blueprint.teammate.panelId])
    assert.deepEqual(commands.map(command => command.bind).sort(), ["alt+shift+l", "mod+alt+m"])
    assert.deepEqual(commands.find(command => command.bind === blueprint.shortcut)?.slash, { name: "smore-linkedin" })
    assert.deepEqual(events, [blueprint.teammate, ["handle", 0]])
    reconnect()
    assert.deepEqual(events.slice(-3), ["handle", blueprint.teammate, ["handle", 0]])
    for (const dispose of cleanup.splice(0)) dispose()
    assert.deepEqual(events.slice(-2), ["disconnected", "handle"])
    const count = events.length
    reconnect()
    assert.equal(events.length, count)
  } finally {
    for (const dispose of cleanup) dispose()
  }
})

function desktop(directory: string, limited: boolean, profile = "local-profile") {
  const memory = new Map<string, unknown>()
  const workspaceId = "80808080-1111-2222-3333-777777777777"
  const sessionId = "ses_camp_team_01ff_ollie"
  const member = { id: sessionId, agent: "camp-team-01ff-ollie", serverId: "local", directory }
  const sender = { connection_id: "selected", member_urn: "urn:li:fsd_profile:sender", display_name: "Pat Morgan",
    confirmed_linkedin_sends_count: 7, status: "connected", can_send: true }
  const { connection_id, member_urn: sender_urn } = sender
  const policy = { connection_id, sender_urn, revision: 3, enabled: true, invitation_note_limit: 200, time_zone: "Europe/London",
    weekly_invitation_limit: 65, daily_limit: 310, windows: [{ day: 1, start: "09:00", end: "17:00" }] }
  const profile_url = "https://www.linkedin.com/in/sam-lee"
  const recipient_urn = "urn:li:fsd_profile:sam"
  const conversation_urn = "urn:li:conversation:sam"
  const person_id = "00000000-1111-2222-3333-444444444444"
  const source_url = "https://example.org/hiring"
  const signal_summary = "We need two more designers."
  const lead = { name: "Sam Lee", profile_url, headline: "Design lead", company: "Oak", signal_summary, source_url,
    invitation_note: "Sam, how is the hiring going?", first_message: "Thanks for connecting, Sam." }
  const message = { urn: "incoming", kind: "human", direction: "inbound", sender_urn: recipient_urn, recipient_urn,
    conversation_urn, body: "Are you free on Monday?", sent_at: "2026-01-04T10:40:00Z" }
  const row = { urn: conversation_urn, recipient_urn, sender_urn, person: { name: lead.name }, conversation_state: "", needs_reply: true,
    invitation_context: { note: "Original invitation", sent_at: "2026-01-03T10:00:00Z" }, last_message: message }
  const campaign = { connection_id, sender_urn, id: "campaign", name: "London", revision: 4, follow_up_delay_seconds: 90, status: "active" }
  const templates: Record<string, string> = { after_accept: "Hello {first_name}", follow_up: "Is {company} still hiring?",
    request_email: "Where should I send it?", thank_you: "Thank you!" }
  const defaults = { revision: 8, after_accept_delay_seconds: 30, follow_up_delay_seconds: 3600, steps: Object.keys(templates),
    templates: { after_accept: 4, follow_up: 7, request_email: 9, thank_you: 2 } }
  const resource = "https://app.makesmores.com/api/v1/mcp"
  const access = "local-fixture-private-access"
  const refresh = "local-fixture-private-refresh"
  const session = JSON.stringify([workspaceId, directory, sessionId])
  const path = (kind: string) => join(directory, ".opencode", `smore-linkedin-${kind}.json`)
  const queue = (): Queue => JSON.parse(read(path("queue"))).sessions[session]
  const draft = { draft_id: "private-draft", type: "invite", platform: "linkedin", state: "queued", poll_after_s: 1 }
  const calls: HttpRequest[] = [], dispatched: Queue[] = [], badges: number[] = [], links: string[] = []
  const refusals = new Map<string, string>()
  type Args = Record<string, string>
  const responses: Record<string, (args: Args) => unknown> = {
    smore_list_linkedin_connections: () => ({ connections: [sender] }),
    smore_get_linkedin_activity_policy: () => policy,
    smore_list_linkedin_account_campaigns: () => ({ items: [campaign] }),
    smore_list_linkedin_conversations: () => ({ items: [row] }),
    smore_get_linkedin_conversation: () => ({ items: [message], inbox_complete: true }),
    smore_get_linkedin_reply: () => { throw new Error("Unexpected receipt read") },
    smore_mark_linkedin_conversation: ({ mark }) => ({ conversation_urn, sender_urn, conversation_state: mark }),
    smore_list_linkedin_people: args => args.cursor ? { items: [{ linkedin_url: "https://www.linkedin.com/in/already" }] } :
      { items: [], next_cursor: "another-page" },
    smore_lookup_linkedin_post_comments: () => ({ items: [{ url: source_url, author: { url: profile_url }, comment: signal_summary }] }),
    smore_list_linkedin_templates: ({ name, revision }) => ({ items: [{ name, revision, text: templates[name] }] }),
    smore_get_linkedin_automation_defaults: () => defaults,
    smore_get_linkedin_account_automation: () => ({ account_id: connection_id, sender_urn, status: "off", revision: 0,
      defaults_revision: null, defaults_current_revision: defaults.revision, inherits: true, exceptions: null }),
    smore_preview_linkedin_template: ({ name, person_id, text }) => ({ name, person_id, text: (text ?? templates[name])
      .replace("{first_name}", "Sam").replace("{company}", "Oak"), over_limit: false, missing: [], revision: text ? 0 : 4 }),
    smore_draft_linkedin_message: () => draft,
    smore_get_draft: () => ({ ...draft, state: "ready", options: [{ body: "Hi Sam!" }] }),
    smore_list_linkedin_campaign_recipients: args => ({ items: args.account_campaign_id === campaign.id ?
      Array.from({ length: 100 }, (_, i) => ({ member_urn: `old-${i}`, invitation_note: "Personal note",
        first_message: "Second message", invitation_sent_at: "2025-04-01T00:00:00Z", message_sent_at: "2025-04-02T00:00:00Z" })) : [] }),
    smore_apply_linkedin_automation: () => {
      dispatched.push(queue())
      return { defaults_revision: 8, results: [{ account_id: connection_id, sender_urn, result: "activated", revision: 9 }] }
    },
    smore_append_linkedin_campaign: () => { dispatched.push(queue()); throw new Error("Offline") },
    smore_submit_linkedin_message: () => { dispatched.push(queue()); throw new Error("Unconfirmed submission") },
  }
  const tools = [...new Set([...chatTools, ...Object.keys(responses)])].map(name => ({ name, inputSchema: { type: "object" } }))
  const request = new Map<string, unknown>()
  type Peer = { workspaceId: string; profile: string; request(id: string): boolean; take(id: string): string | null; disconnect(): void }
  let peer!: Peer
  let routed: typeof member | null = null
  let changed!: () => void, dispose!: () => void, render!: (view: Pick<View, "dark" | "Memo">, props: Partial<PanelProps>) => Widget
  let sidebar!: (view: Pick<View, "dark" | "Memo">) => Widget | null
  let header!: (view: { Handler(fn: () => void): () => void }, props: SessionHeaderSlotProps) => Widget | null
  const toggles: string[] = []
  let withdrawn = false, removed = false, serial = 0, generation = 1, opened = 0
  const team = { register: () => "ollie", setBadge: (_: string, count: number) => badges.push(count), unregister() {} }
  const listeners = new Set<() => void>()
  type Account = { workspaceId: string; profile: string; workspaceName?: string }
  const editorListeners = new Set<(text: string) => void>()
  const editors: Pick<Editor, "Text" | "SetText" | "Focused">[] = []
  const editorSignal = { Connect(fn: (text: string) => void) {
    editorListeners.add(fn)
    return { Disconnect: () => editorListeners.delete(fn) }
  } }
  const channel = { account: { workspaceId, profile } as Account | null, openAccount: () => { opened++ },
    session: () => sessionId, take: (id: string) => {
    const result = request.get(id)
    request.delete(id)
    return result
  } }
  const services: Record<string, unknown> = {
    Composer: { Active: () => true, Directory: () => directory, Quotable: () => true, Focus() {} },
    Embeds: { Available: () => false },
    Store: { Memory: (key: string, initial: unknown) => ({
      Get: () => memory.get(key) ?? initial, Set: (value: unknown) => memory.set(key, value),
    }) },
    System: { RandomId: () => `generated-${++serial}`, OpenExternal: (url: string) => links.push(url) },
    Dialog: {},
    Contracts: {
      Use: (name: string) => ({ Get: () => name === "camp.teammates" ? team : channel, Generation: () => generation,
        Changed: { Connect(fn: () => void) {
          if (name === "camp.smore.mcp.linkedin" || name === "camp.ollie.mcp") listeners.add(fn)
          return { Disconnect: () => listeners.delete(fn) }
        } } }),
      Provide: (name: string, api: Peer) => {
        assert.equal(name, "smore-linkedin.ollie")
        peer = api
        return { Withdraw() { withdrawn = true } }
      },
    },
    Sessions: { Get: () => member, Routed: () => routed, RoutedChanged: { Connect(fn: () => void) { changed = fn } } },
    Layout: { PanelState: () => "visible", TogglePanel: (id: string) => toggles.push(id) },
    Server: { IsLocal: () => true },
    Process: { ...python },
    Workspace: { StatAsync: async () => ({ exists: false }), WriteFileAsync() { throw new Error("Unexpected foreground save") } },
    App: { PluginDataDir: () => "/private/plugin-data/smore-linkedin", ListDataDirAsync: async () => [],
      ReadDataFileAsync: async () => null, WriteDataFileAsync: async () => ({ ok: false }) },
    Secrets: {
      Available: () => true,
      GetAsync: async (key: string) => key === "smore.oauth.smore-linkedin" ?
        JSON.stringify({ resource, workspace: workspaceId, scopes: limited ? blueprint.scopes.slice(0, 3) : blueprint.scopes,
          client: "native", access, refresh, camp: JSON.stringify([profile, workspaceId]) }) : null,
      DeleteAsync: async () => { removed = true; return true },
    },
    Http: { async FetchAsync(req: HttpRequest) {
      if (req.url.endsWith("/.well-known/oauth-authorization-server")) return { ok: false }
      calls.push(req)
      const { id, params, method } = req.json
      const code = refusals.get(params.name)
      if (code) return { status: 200, ok: true, json: { id, jsonrpc: "2.0",
        result: { isError: true, content: [{ type: "text", text: `${code}: Request refused.` }] } } }
      const result = method === "tools/list" ? { tools } : { structuredContent: await responses[params.name](params.arguments) }
      return { status: 200, ok: true, json: { id, jsonrpc: "2.0", result } }
    } },
  }
  const ctx = {
    GetService: (name: string) => services[name],
    CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    CreateEditor() {
      let text = ""
      let focus = false
      const editor = { Text: () => text, SetText: (s: string) => { text = s },
        Focus() { focus = true }, Blur() { focus = false }, Focused: () => focus, Changed: editorSignal, KeyPressed: editorSignal }
      editors.push(editor)
      return editor
    },
    AddSlot(spec: { at: string; render: typeof header }) {
      if (spec.at === "session.header") header = spec.render
      if (spec.at === "sidebar.section") sidebar = spec.render as unknown as typeof sidebar
    },
    AddCommand() {}, AddPanel(spec: { render: typeof render }) { render = spec.render },
    Disposing: { Connect(fn: () => void) { dispose = fn } },
  } as unknown as WindowContext
  const start = (name?: string, args: object = {}, changes: object = {}) => {
    const id = `id-${++serial}`
    request.set(id, { workspaceId, sessionId, directory, method: name ? "tools/call" : "tools/list",
      params: { name, arguments: args }, ...changes })
    assert.equal(peer.request(id), true)
    assert.equal(request.has(id), true)
    return id
  }
  const turn = async (name?: string, args: object = {}, changes: object = {}) => {
    const id = start(name, args, changes)
    await flush()
    const answer = peer.take(id)
    assert.equal(peer.take(id), null)
    if (!answer) throw new Error("Missing answer")
    return JSON.parse(answer)
  }
  const memo = new Map<string, { version: MemoVersion; value: UiNode | null }>()
  const tree = (width = 470, height = 714, dark = false) => {
    const all: Widget[] = []
    function walk(node: Widget) { all.push(node); node.children?.forEach(walk) }
    walk(render({ dark, Memo(key, version, build) {
      const saved = memo.get(key)
      if (saved && saved.version === version) return saved.value
      const value = build() ?? null
      memo.set(key, { version, value })
      return value
    } }, { width, height, active: true }))
    return all
  }
  const words = () => tree().map(w => w.text).filter(Boolean).join("\n")
  const control = (id: string) => {
    const result = tree().find(w => w.key === id && (w.onChange || w.onPress || w.editor))
    if (!result) throw new Error(`Missing ${id}: ${words()}`)
    assert.notEqual(result.disabled, true)
    return result
  }
  async function press(id: string, value?: string) {
    const w = control(id === "tab" ? `tab-${value}` : id)
    if (w.onChange) w.onChange({ value: value ?? "" })
    else w.onPress!()
    await flush()
  }
  return { ctx, services, turn, start, lead, sender, policy, defaults, person_id, queue, path, session, dispatched, badges, links, calls, words, tree, control, press,
    access, refresh, workspaceId, resource, responses, refusals, editors, editorListeners,
    tools,
    profile, opened: () => opened, changeAccount: (account: Account | null, notify = true) => {
      channel.account = account
      generation++
      if (notify) for (const fn of [...listeners]) fn()
    },
    toggles, sidebar: (dark = false) => sidebar({ dark, Memo: (_k, _v, build) => build() ?? null }),
    header: (props: SessionHeaderSlotProps = {}) => header({ Handler: fn => fn }, { sessionId, directory, ...props }),
    peer: () => peer, withdrawn: () => withdrawn, removed: () => removed, dispose: () => dispose(),
    route: (other: boolean) => { routed = other ? { ...member, id: "unrelated", directory: "/another", agent: "someone-else" } : member; changed() },
    sent: (name: string) => calls.filter(c => c.json.params.name === name).map(c => c.json.params.arguments) }
}

test("Camp uses native LinkedIn sign-in through cancellation, browser approval and workspace verification", async () => {
  const f = desktop("/local", false)
  f.changeAccount({ workspaceId: f.workspaceId, profile: f.profile, workspaceName: "Acme" })
  let probes = 0
  f.services.Embeds = { Available() { probes++; return true } }
  let saved = ""
  Object.assign(f.ctx.GetService("Secrets"), {
    GetAsync: async () => null,
    SetAsync: async (_: string, value: string) => { saved = value; return true },
  })
  const state = "s".repeat(43)
  const code = "c".repeat(43)
  let deliver = (_: string) => {}
  Object.assign(f.ctx.GetService("Process"), { Spawn: () => ({
    Running: () => true, Kill() {}, Exited: { Connect() {} },
    Output: { Connect(fn: (stream: string, text: string) => void) {
      deliver = url => fn("stdout", JSON.stringify({ url }) + "\n")
      fn("stdout", JSON.stringify({ port: 41234, state, verifier: code, challenge: code }) + "\n")
    } },
  }) })
  const http = f.ctx.GetService("Http")
  const send = http.FetchAsync
  Object.assign(http, { async FetchAsync(req: HttpRequest) {
    if (req.url.endsWith("/oauth/register")) return { ok: true, json: { client_id: "native" } }
    if (req.url.endsWith("/oauth/token")) return { ok: true, json: {
      resource: f.resource, token_type: "Bearer", scope: blueprint.scopes.join(" "),
      access_token: f.access, refresh_token: f.refresh,
    } }
    return send(req)
  } })
  const setup = await loadPanel()
  setup(f.ctx)
  try {
    await flush()
    assert.match(f.words(), /Sign in to S’more/)
    await f.press("signIn")
    assert.match(f.words(), /Finish sign-in in your browser/)
    const stale = deliver
    await f.press("cancel")
    await f.press("signIn")
    assert.equal(f.opened(), 0)
    assert.equal(f.links.length, 2)
    assert.equal(new URL(f.links[1]).pathname, "/oauth/authorize")
    const callback = `http://127.0.0.1:41234/callback?state=${state}&code=${code}`
    stale(callback)
    await flush()
    assert.equal(saved, "")
    deliver(callback)
    await flush()
    assert.match(f.words(), /Use Camp workspace/)
    assert.match(f.words(), /Acme/)
    assert.ok(!f.words().includes(f.workspaceId))
    f.changeAccount({ workspaceId: f.workspaceId, profile: f.profile, workspaceName: f.workspaceId })
    assert.match(f.words(), /Current Camp workspace/)
    assert.ok(!f.words().includes(f.workspaceId))
    f.changeAccount({ workspaceId: f.workspaceId, profile: f.profile, workspaceName: "New name" })
    assert.match(f.words(), /New name/)
    await f.press("choose")
    assert.equal(JSON.parse(saved).workspace, f.workspaceId)
    assert.equal(f.peer().workspaceId, f.workspaceId)
    assert.equal(f.peer().profile, f.profile)
    assert.equal(probes, 0)
  } finally { f.dispose() }
})

test("Bundled LinkedIn waits for Camp through cold start, passive workspace and sign-out without OAuth", async () => {
  const f = desktop("/local", false)
  Object.assign(f.ctx.GetService("App"), { PluginOptions: () => ({ campSharedLogin: true }) })
  let reads = 0
  Object.assign(f.ctx.GetService("Secrets"), { GetAsync() { reads++; return null } })
  const contracts = f.ctx.GetService("Contracts")
  const use = contracts.Use.bind(contracts)
  let cold = true
  Object.assign(contracts, { Use(name: string) {
    const handle = use(name)
    return { ...handle, Get: () => cold ? null : handle.Get() }
  } })
  const setup = await loadPanel()
  setup(f.ctx)
  try {
    await flush()
    assert.equal(f.sidebar(), null)
    assert.match(f.words(), /Sign in to S’more/)
    assert.match(f.words(), /Choose your S’more account in Camp/)
    assert.doesNotMatch(f.words(), /Connect through Camp/)
    cold = false
    for (const value of [{ workspaceId: f.workspaceId, profile: f.profile }, null]) {
      f.changeAccount(value)
      await flush()
      assert.equal(f.sidebar(), null)
      assert.match(f.words(), /Sign in to S’more/)
      assert.match(f.words(), /Choose your S’more account in Camp/)
      await f.press("signIn")
    }
    assert.equal(f.opened(), 2)
    assert.equal(reads, 0)
    assert.equal(f.links.length, 0)
    assert.equal(f.calls.length, 0)
  } finally { f.dispose() }
})

test("LinkedIn shows the current shared Camp workspace name without prompting for another login", async () => {
  const f = desktop("/local", false)
  Object.assign(f.ctx.GetService("App"), { PluginOptions: () => ({ campSharedLogin: true }) })
  const requests = new Map<string, string>()
  const channel = {
    profile: f.profile, workspaceId: f.workspaceId, workspaceName: "North Shore", generation: 1,
    sidebarRequest(body: string) {
      const rpc = JSON.parse(body)
      const result = rpc.method === "tools/list" ? { tools: f.tools } :
        { structuredContent: f.responses[rpc.params.name](rpc.params.arguments) }
      requests.set(String(rpc.id), JSON.stringify({ status: 200, json: { id: rpc.id, jsonrpc: "2.0", result } }))
      return String(rpc.id)
    },
    result(id: string) { return requests.get(id) ?? null },
  }
  f.changeAccount(channel)
  let reads = 0
  Object.assign(f.ctx.GetService("Secrets"), { GetAsync() { reads++; return null } })
  const setup = await loadPanel()
  setup(f.ctx)
  try {
    f.route(false)
    await flush()
    assert.equal(f.sidebar(), null)
    assert.equal(f.peer().workspaceId, f.workspaceId)
    assert.ok(requests.size > 0)
    assert.equal(f.control("tab-Dashboard").selected, true)
    for (const tab of ["Leads", "Lists", "Outreach", "Inbox", "Dashboard"]) {
      await f.press("tab", tab)
      assert.equal(f.control(`tab-${tab}`).selected, true)
      assert.ok(f.tree().some(row => row.key === `page:${tab}`))
    }
    await f.press("tab", "Settings")
    assert.match(f.words(), /North Shore/)
    assert.ok(!f.tree().some(row => row.key === "signOut"))
    assert.ok(!f.words().includes(f.workspaceId))
    assert.equal(reads, 0)
    assert.equal(f.links.length, 0)
    assert.equal(f.calls.length, 0)
  } finally { f.dispose() }
})

async function standaloneApproval(limited = true) {
  const f = desktop("/local", limited)
  const contracts = f.ctx.GetService("Contracts")
  const services = f.ctx.GetService("Secrets")
  let saved = JSON.stringify({ resource: f.resource, workspace: "", scopes: limited ? blueprint.scopes.slice(0, 3) : blueprint.scopes,
    client: "native", access: f.access, refresh: f.refresh })
  Object.assign(contracts, { Use: () => ({ Get: () => null, Changed: { Connect: () => ({ Disconnect() {} }) } }) })
  Object.assign(services, {
    GetAsync: async () => saved,
    SetAsync: async (_: string, value: string) => { saved = value; return true },
  })
  const url = `https://app.makesmores.com/app/settings?platform=linkedin&workspace_id=${f.workspaceId}`
  f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender], connect_url: url })
  const setup = await loadPanel()
  return { ...f, url, saved: () => JSON.parse(saved), async mount() { setup(f.ctx); f.route(false); await flush() } }
}

test("Standalone Switch workspace waits for confirmation, opens sign-in and keeps each workspace's drafts separate", async () => {
  const f = await standaloneApproval(false)
  const other = "11111111-2222-3333-4444-555555555555"
  const file = "smore-linkedin-queue.json"
  const queue = (name: string) => ({ ...blank(), cards: [{ ...f.lead, row_id: name, pendingCampaign: name, state: "new",
    detail: "", connection_id: f.sender.connection_id, signal_type: "linkedin_post", observed_at: "2026-01-01T00:00:00Z" }] })
  const saved = JSON.stringify({ version: 1, sessions: {
    [f.session]: queue("First campaign"), [f.session.replace(f.workspaceId, other)]: queue("Second campaign"),
  } })
  const files = new Map([[file, saved]])
  Object.assign(f.ctx.GetService("App"), {
    async ListDataDirAsync() { return [...files.keys()].map(name => ({ name })) },
    async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string) { files.set(name, value); return { ok: true } },
    async DeleteDataFileAsync(name: string) { return files.delete(name) },
  })
  let confirm = false
  let revoked = 0
  const state = "s".repeat(43), code = "c".repeat(43)
  Object.assign(f.ctx.GetService("Dialog"), { ConfirmAsync: async () => confirm,
    PromptAsync: async () => `http://127.0.0.1:41234/callback?state=${state}&code=${code}` })
  Object.assign(f.ctx.GetService("Process"), { Spawn: () => ({
    Running: () => true, Kill() {}, Exited: { Connect() {} },
    Output: { Connect(fn: (stream: string, text: string) => void) {
      fn("stdout", JSON.stringify({ port: 41234, state, verifier: code, challenge: code }) + "\n")
    } },
  }) })
  const service = f.ctx.GetService("Http")
  const send = service.FetchAsync
  Object.assign(service, { async FetchAsync(req: HttpRequest) {
    if (req.url.endsWith("/.well-known/oauth-authorization-server")) return { ok: true, json: {
      issuer: "https://app.makesmores.com", revocation_endpoint: "https://app.makesmores.com/oauth/revoke" } }
    if (req.url.endsWith("/oauth/revoke")) { revoked++; return { ok: true } }
    if (req.url.endsWith("/oauth/register")) return { ok: true, json: { client_id: "second-client" } }
    if (req.url.endsWith("/oauth/token")) return { ok: true, json: { resource: f.resource, token_type: "Bearer",
      scope: blueprint.scopes.join(" "), access_token: "second-access", refresh_token: "second-refresh" } }
    return send(req)
  } })
  await f.mount()
  try {
    assert.ok(f.sidebar())
    assert.match(f.words(), /First campaign/)
    assert.doesNotMatch(f.words(), /Second campaign/)
    await f.press("tab", "Settings")
    assert.equal(f.control("workspace").text, "Switch workspace")
    await f.press("workspace")
    assert.equal(f.removed(), false)
    assert.equal(revoked, 0)
    assert.equal(f.links.length, 0)
    assert.equal(f.saved().workspace, f.workspaceId)
    assert.match(f.words(), /Approved workspace/)
    assert.ok(!f.words().includes(f.workspaceId))
    confirm = true
    await f.press("workspace")
    assert.equal(f.removed(), true)
    assert.equal(revoked, 1)
    assert.match(f.links.at(-1)!, /\/oauth\/authorize\?client_id=second-client&/)
    assert.doesNotMatch(f.words(), /First campaign|Second campaign/)
    f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender], connect_url: f.url.replace(f.workspaceId, other) })
    await f.press("paste")
    await flush()
    assert.equal(f.saved().workspace, other)
    assert.match(f.words(), /Second campaign/)
    assert.doesNotMatch(f.words(), /First campaign/)
    assert.equal(files.get(file), saved)
    assert.deepEqual(f.dispatched, [])
  } finally { f.dispose() }
})

test("Switching chats disconnects old editors, including an open comment, before loading another session", async () => {
  const f = await standaloneApproval(false)
  await f.mount()
  try {
    assert.equal(f.editorListeners.size, 6)
    for (let i = 0; i < 12; i++) {
      const initial = [...f.editorListeners]
      await f.press("debug")
      await f.press("comment")
      assert.equal(f.editorListeners.size, 8)
      const comment = f.control("comment-text").editor!
      comment.SetText("Discard this comment")
      await f.press("cancel-comment")
      assert.equal(comment.Text(), "")
      assert.deepEqual([...f.editorListeners], initial)
      await f.press("comment")
      assert.equal(f.control("comment-text").editor, comment)
      assert.equal(comment.Text(), "")
      for (const editor of f.editors) editor.SetText("Private to this chat")
      const previous = [...f.editorListeners]
      f.route(i % 2 === 0)
      await flush()
      assert.equal(f.editors.length, 6)
      assert.ok(f.editors.every(editor => !editor.Text() && !editor.Focused()))
      assert.equal(f.editorListeners.size, 6)
      assert.ok(previous.every(listener => !f.editorListeners.has(listener)))
    }
    await f.press("tab", "Settings")
    const prior = [...f.editorListeners]
    for (const editor of f.editors) editor.SetText("Private to this account")
    await f.press("signOut")
    assert.ok(f.editors.every(editor => !editor.Text() && !editor.Focused()))
    assert.ok(prior.every(listener => !f.editorListeners.has(listener)))
  } finally { f.dispose() }
  assert.equal(f.editorListeners.size, 0)
})

test("An old comment lookup and stale controls leave the next chat's editor and composer alone", async () => {
  const f = await standaloneApproval(false)
  const pending = gate()
  const quotes: ComposerQuoteSpec[] = []
  let reading = false
  Object.assign(f.ctx.GetService("Workspace"), { async ReadFileAsync() {
    reading = true
    await pending.wait
    return {}
  } })
  Object.assign(f.ctx.GetService("Composer"), { Directory: () => f.ctx.GetService("Sessions").Routed()?.directory,
    AttachQuote: (quote: ComposerQuoteSpec) => quotes.push(quote) })
  await f.mount()
  try {
    await f.press("debug")
    await f.press("comment")
    const editor = f.control("comment-text").editor!
    editor.SetText("Private to the first chat")
    const cancel = f.control("cancel-comment").onPress!
    const attach = f.control("add-comment").onPress!
    attach()
    assert.equal(reading, true)
    f.route(true)
    await flush()
    await f.press("debug")
    await f.press("comment")
    assert.equal(f.control("comment-text").editor, editor)
    assert.equal(editor.Text(), "")
    editor.SetText("Private to the second chat")
    pending.release()
    await flush()
    cancel()
    attach()
    await flush()
    assert.equal(f.control("comment-text").editor!.Text(), "Private to the second chat")
    assert.equal(f.editorListeners.size, 8)
    assert.deepEqual(quotes, [])
    assert.deepEqual(f.dispatched, [])
  } finally { pending.release(); f.dispose() }
})

test("standalone list import checks identities, authorship and approvals and binds the chosen campaign", async () => {
  const f = await standaloneApproval(false)
  const files = new Map<string, string>()
  const app = f.ctx.GetService("App")
  const session = JSON.parse(f.session)[2]
  const path = `drafts-${session}.json`
  const lead = { ...f.lead, observed_at: "2025-02-01T00:00:00Z", signal_type: "linkedin_post" }
  const data = { name: "Design prospects", workspace: f.workspaceId, session, member: f.sender.member_urn,
    connection: f.sender.connection_id, campaign: "", confirmed: true, leads: [lead, lead] }
  const campaign = { id: "one", name: "Design teams", status: "active" }
  f.responses.smore_list_workspace_campaigns = () => ({ items: [campaign] })
  Object.assign(app, {
    async ListDataDirAsync() { return [...files.keys()].map(name => ({ name })) },
    async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string) { files.set(name, value); return { ok: true } },
    async DeleteDataFileAsync(name: string) { return files.delete(name) },
  })
  await f.mount()
  try {
    await f.press("tab", "Lists")
    for (const change of [{ session: "other" }, { workspace: "other" }, { member: "other" }, { connection: "other" },
        { confirmed: false }, { state: "approved" }, { leads: [{ ...lead, key: "approved" }] }]) {
      files.set(path, JSON.stringify({ ...data, ...change }))
      await f.press("import")
      assert.ok(files.has(path))
      assert.equal(files.has("smore-linkedin-queue.json"), false)
    }
    files.set(path, JSON.stringify(data))
    await f.press("import")
    assert.ok(!files.has(path), f.words())
    const queue = (): Queue => JSON.parse(files.get("smore-linkedin-queue.json")!).sessions[f.session]
    assert.equal(queue().cards.length, 1)
    const card = queue().cards[0]
    assert.equal(card.state, "new")
    assert.equal(card.invitation_note, lead.invitation_note)
    assert.equal(card.list?.name, data.name)
    assert.ok(f.tree(864).some(w => w.key === `campaign:${card.list!.id}`))
    assert.ok(!f.tree().some(w => w.key === `campaign:${card.list!.id}`))
    await f.press("tab-Needs review")
    await f.press(`showList:${card.list!.id}`)
    await f.press("showList")
    await f.press(`showList:${card.list!.id}`)
    Object.assign(f.ctx.GetService("Dialog"), { PromptAsync: async () => "New campaign" })
    await f.press(`campaignName:${card.list!.id}`)
    assert.match(f.words(), /Create workspace campaign/)
    await f.press("cancel")
    assert.equal(queue().cards[0].pendingCampaign, undefined)
    assert.deepEqual(f.sent("smore_create_workspace_campaign"), [])
    const original = f.saved()
    const service = f.ctx.GetService("Http")
    const send = service.FetchAsync
    const state = "B".repeat(43)
    const code = "C".repeat(43)
    const access = "admin-access"
    let attempts = 0
    let revoked = 0
    let created = false
    let requestKey: string | undefined
    const added = { id: "two", name: "New campaign", type: "lead_list", status: "active" }
    f.responses.smore_list_workspace_campaigns = () => ({ items: created ? [campaign, added] : [campaign] })
    let deliver = (_: string) => {}
    Object.assign(f.ctx.GetService("Process"), { Spawn: () => ({
      Running: () => true, Kill() {}, Exited: { Connect() {} },
      Output: { Connect(fn: (stream: string, text: string) => void) {
        deliver = url => fn("stdout", JSON.stringify({ url }) + "\n")
        fn("stdout", JSON.stringify({ port: 41234, state, verifier: code, challenge: code }) + "\n")
      } },
    }) })
    Object.assign(service, { async FetchAsync(req: HttpRequest) {
      if (req.url.endsWith("/oauth/register")) return { ok: true, json: { client_id: "campaign-client" } }
      if (req.url.endsWith("/oauth/token")) return { ok: true, json: { resource: f.resource, token_type: "Bearer",
        scope: "linkedin:outreach:read admin:write", access_token: access, refresh_token: "temporary" } }
      if (req.url.endsWith("/.well-known/oauth-authorization-server")) return { ok: true, json: {
        issuer: "https://app.makesmores.com", revocation_endpoint: "https://app.makesmores.com/oauth/revoke" } }
      if (req.url.endsWith("/oauth/revoke")) { revoked++; return { ok: true } }
      if (req.headers?.Authorization !== `Bearer ${access}`) return send(req)
      const { id, method, params } = req.json
      const success = (result: unknown) => ({ ok: true, status: 200, json: { id, jsonrpc: "2.0", result } })
      if (method === "tools/list") return success({ tools: [{ name: "smore_create_workspace_campaign", inputSchema: { type: "object" } }] })
      if (params.name === "smore_list_linkedin_connections") return send(req)
      assert.equal(params.name, "smore_create_workspace_campaign")
      assert.equal(req.headers?.["X-Workspace-ID"], f.workspaceId)
      const key = queue().cards[0].creationKey
      assert.ok(key)
      requestKey ??= key
      assert.equal(requestKey, key)
      assert.equal(req.headers?.["Idempotency-Key"], key)
      assert.deepEqual(params.arguments, { name: added.name, type: "lead_list", idempotency_key: key })
      if (!attempts++) return { status: 503 }
      created = true
      return success({ structuredContent: added })
    } })
    const create = async () => {
      await f.press(`campaignName:${card.list!.id}`)
      await f.press("confirm")
      assert.match(f.words(), /Approve access in your browser/)
      deliver(`http://127.0.0.1:41234/callback?state=${state}&code=${code}`)
      await flush()
    }
    await f.press(`campaignName:${card.list!.id}`)
    await f.press("confirm")
    await f.press("cancel")
    deliver(`http://127.0.0.1:41234/callback?state=${state}&code=${code}`)
    await flush()
    assert.equal(attempts, 0)
    assert.deepEqual(queue().cards[0], card)
    const originalListing = f.responses.smore_list_linkedin_connections
    f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender],
      connect_url: f.url.replace(f.workspaceId, "11111111-2222-3333-4444-555555555555") })
    await create()
    assert.equal(attempts, 0)
    assert.deepEqual(queue().cards[0], card)
    assert.deepEqual(f.saved(), original)
    f.responses.smore_list_linkedin_connections = originalListing
    await create()
    const key = queue().cards[0].creationKey
    assert.ok(key)
    assert.equal(queue().cards[0].pendingCampaign, added.name)
    assert.ok(!f.words().includes("Ask a workspace admin"))
    await create()
    assert.equal(attempts, 2)
    assert.equal(revoked, 3)
    assert.deepEqual(f.saved(), original)
    assert.equal(queue().cards[0].campaign?.id, added.id)
    assert.equal(queue().cards[0].creationKey, undefined)
    assert.deepEqual(queue().enrollments, [])
    await f.press(`campaign:${card.list!.id}`, campaign.id)
    assert.equal(queue().cards[0].campaign?.id, campaign.id)
    await f.press(`showLead:${card.row_id}`)
    assert.ok(f.words().includes(lead.invitation_note))
    await f.press(`crm:${card.row_id}:Working`)
    assert.equal(queue().cards[0].crm, "Working")
    await f.press(`crm:${card.row_id}:Open`)
    assert.equal(queue().cards[0].crm, "Open")
    await f.press("showLead")
    await f.press("tab", "Lists")
    await f.press(`showList:${card.list!.id}`)
    await f.press(`list:${card.list!.id}`)
    assert.ok(f.tree(864).some(w => w.key === `edit:${card.row_id}`))
    await f.press(`showLead:${card.row_id}`)
    assert.ok(f.words().includes(lead.invitation_note))
    await f.press("showLead")
    const search = f.control("search").editor!
    search.SetText("someone else")
    assert.match(f.words(), /No matching prospects/)
    assert.ok(!f.tree().some(w => w.key === "batch"))
    search.SetText("")
    await f.press("batch")
    assert.match(f.words(), /Workspace campaign: Design teams/)
    await f.press("cancel")
    assert.deepEqual(f.sent("smore_append_linkedin_campaign"), [])
    assert.deepEqual(queue().enrollments, [])
  } finally { f.dispose() }
})

test("the lead skill requires a sender choice and calculates pooled results by invitation", () => {
  const skill = join(checkout, "gui/skills/smore-linkedin-leads")
  const script = `
import sys
sys.path.insert(0,sys.argv[1])
from leads import summarize, instant
def row(sender,member,replied):
    return dict(sender=sender,member=member,invited="2025-01-01T00:00:00Z",replied="2025-01-02T00:00:00Z" if replied else None)
rows=[row("a","one",True),row("a","one",True),row("b","one",False),row("b","two",False)]
now=instant("2025-01-10T00:00:00Z")
assert summarize(rows,["a","b"],now)["pooled"]["reply_percent"] == 33.33
assert summarize(rows,["a"],now)["pooled"]["reply_percent"] == 100
assert summarize(rows,["b"],now)["pooled"]["reply_percent"] == 0
`
  execFileSync("python3", ["-I", "-B", "-c", script, skill])
  const missing = spawnSync("python3", ["-I", "-B", join(skill, "leads.py"), "--workspace", "test", "analyze"], { encoding: "utf8" })
  assert.equal(missing.status, 2)
  assert.match(missing.stderr, /--all-senders/)
})

test("standalone approval opens the verified workspace without asking for an ID", async () => {
  const f = await standaloneApproval()
  await f.mount()
  try {
    assert.equal(f.saved().workspace, f.workspaceId)
    assert.equal(f.calls[0].json.method, "tools/call")
    assert.deepEqual(f.calls[0].json.params, { name: "smore_list_linkedin_connections", arguments: {} })
    assert.equal(f.calls[0].headers?.["X-Workspace-ID"], undefined)
    assert.equal(f.calls[1].json.method, "tools/list")
    assert.ok(f.calls.slice(1).every(r => r.headers?.["X-Workspace-ID"] === f.workspaceId))
    assert.equal(f.sent("smore_list_linkedin_conversations").length, 1)
    assert.doesNotMatch(f.words(), /workspace ID/i)
    assert.equal(f.links.length, 0)
  } finally { f.dispose() }
})

test("Dashboard shows saved activity and keeps ready campaigns first across reload and refresh", async () => {
  const f = await standaloneApproval(false)
  f.tools.push({ name: "smore_get_linkedin_outbound_stats", inputSchema: { type: "object" } })
  const files = new Map<string, string>()
  const sessionId = JSON.parse(f.session)[2]
  const app = f.ctx.GetService("App")
  Object.assign(app, {
    async ListDataDirAsync() { return [...files.keys()].map(name => ({ name })) },
    async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string) { files.set(name, value); return { ok: true } },
    async DeleteDataFileAsync(name: string) { return files.delete(name) },
  })
  const now = Date.now()
  const day = 86400000
  const totals = (period: 30, invited: number) => ({ period, zone: "Europe/London", loaded: true,
    current: { from: now - period * day, to: now, invited, accepted: 3, replied: 1, daily: [invited, ...Array(period - 1).fill(0)] },
    prior: { from: now - 2 * period * day, to: now - period * day, invited: 2, accepted: 1, replied: 0,
      daily: [2, ...Array(period - 1).fill(0)] } })
  const campaign = { id: "big", name: "Larger campaign" }
  const list = { id: "ready-list", name: "Ready list", member: f.sender.member_urn }
  const person = { id: "contact-big", name: "Alex Chen", title: "Design lead", company: "Oak", url: "https://www.linkedin.com/in/alex",
    state: "invited", invited: "2025-01-02T00:00:00Z", accepted: "", replied: "", campaign }
  const seed = DashboardCache(app, f.ctx.GetService("Store").Memory("dashboard-seeding", false),
    JSON.stringify([f.workspaceId, "/local", sessionId]), f.sender.connection_id, f.sender.member_urn, () => "seed")
  await seed.directory({ people: [person], campaigns: [campaign] }, () => true)
  await seed.account({ status: "paused", name: "Account campaign", follow_up_delay_seconds: 3600 }, () => true)
  await seed.overview(30, totals(30, 1234), () => true)
  const lead = { ...f.lead, signal_type: "linkedin_post", observed_at: "2025-01-03T10:00:00Z", first_name: "Sam" }
  const card = { ...lead, row_id: "ready-row", connection_id: f.sender.connection_id, state: "new", detail: "", list, crm: "Open" }
  files.set("smore-linkedin-queue.json", JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), cards: [card] } } }))
  await f.mount()
  try {
    f.tree(864)
    await flush()
    await flush()
    const page = f.words()
    assert.match(page, /1234/)
    assert.match(page, /Showing saved activity · Refresh for updates/)
    const rows = () => f.tree(864).filter(w => w.key?.startsWith("campaignLeads:")).map(w => w.key)
    assert.deepEqual(rows(), [`campaignLeads:list:${list.id}`, `campaignLeads:${campaign.id}`])
    assert.equal(f.sent("smore_get_linkedin_outbound_stats").length, 0)
    assert.equal(f.sent("smore_list_linkedin_people").length, 0)
    await f.press("tab", "Lists")
    await f.press("tab", "Leads")
    await f.press("tab", "Dashboard")
    assert.equal(f.sent("smore_list_workspace_campaigns").length, 0)
    assert.equal(f.sent("smore_list_linkedin_account_campaigns").length, 0)
    assert.equal(f.sent("smore_list_linkedin_people").length, 0)
    assert.equal(f.sent("smore_get_linkedin_outbound_stats").length, 0)
    f.responses.smore_get_linkedin_outbound_stats = filters => ({ filters, invitations_sent: 4321, accepted_connections: 12, people_who_replied: 5, daily: [] })
    f.responses.smore_list_workspace_campaigns = () => ({ items: [{ ...campaign, name: "Fresh campaign", status: "active" }] })
    f.responses.smore_list_linkedin_people = () => ({ items: [{ ...person, contact_id: person.id, linkedin_url: person.url, invited_at: person.invited, workspace_campaign: campaign }] })
    await f.press("overview")
    for (let i = 0; i < 12 && !f.words().includes("4321"); i++) await flush()
    assert.match(f.words(), /4321/)
    assert.match(f.words(), /Fresh campaign/)
    assert.doesNotMatch(f.words(), /Showing saved activity/)
    assert.deepEqual(rows(), [`campaignLeads:list:${list.id}`, `campaignLeads:${campaign.id}`])
    assert.equal(f.sent("smore_get_linkedin_outbound_stats").length, 2)
    const saved = JSON.parse(files.get("dashboard-v1.json")!)
    assert.equal(saved[0].directory.campaigns[0].name, "Fresh campaign")
    assert.equal(saved[0].overviews[30].value.current.invited, 4321)
    assert.equal(saved[0].account.value.status, "active")
    assert.ok(!files.get("dashboard-v1.json")!.includes(f.access))
    f.responses.smore_get_linkedin_outbound_stats = filters => ({ filters: { ...filters, sender_urn: "someone-else" }, invitations_sent: 555, accepted_connections: 8, people_who_replied: 2 })
    f.responses.smore_list_linkedin_people = () => { throw new Error("Interrupted") }
    f.responses.smore_list_workspace_campaigns = () => ({ items: [{ ...campaign, name: "Incomplete refresh", status: "active" }] })
    await f.press("overview")
    await flush()
    assert.match(f.words(), /Invited\n4321/)
    assert.match(f.words(), /Showing saved activity/)
    assert.match(f.words(), /Fresh campaign/)
    assert.doesNotMatch(f.words(), /Incomplete refresh|Couldn’t load activity/)
    const retained = JSON.parse(files.get("dashboard-v1.json")!)[0]
    assert.deepEqual(retained.directory, saved[0].directory)
    assert.deepEqual(retained.overviews[30], saved[0].overviews[30])
    assert.deepEqual(f.dispatched, [])
  } finally { f.dispose() }
})

test("Dashboard keeps both Ready campaigns and their neighbors in place while counts load and change", async () => {
  const f = await standaloneApproval(false)
  const files = new Map<string, string>()
  Object.assign(f.ctx.GetService("App"), {
    async ListDataDirAsync() { return [...files.keys()].map(name => ({ name })) },
    async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string) { files.set(name, value); return { ok: true } },
  })
  const large = { id: "large", name: "Quarterly", status: "active" }
  const small = { id: "small", name: "Design", status: "active" }
  const empty = { id: "empty", name: "Alumni", status: "active" }
  const past = { id: "past", name: "Last summer", status: "active" }
  const cards = [large, large, small].map((c, i) => ({ ...f.lead, profile_url: `${f.lead.profile_url}-${i}`,
    row_id: `row-${i}`, signal_type: "linkedin_post", observed_at: "2026-01-01T00:00:00Z", connection_id: f.sender.connection_id,
    pendingCampaign: c.name, state: "new", detail: "" }))
  files.set("smore-linkedin-queue.json", JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), cards } } }))
  let release!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  f.tools.push({ name: "smore_get_linkedin_outbound_stats", inputSchema: { type: "object" } })
  f.responses.smore_get_linkedin_outbound_stats = async filters => {
    await delayed
    return { filters, invitations_sent: 132, accepted_connections: 9, people_who_replied: 3, daily: [] }
  }
  f.responses.smore_list_workspace_campaigns = () => ({ items: [small, empty, large, past] })
  const people = (campaign: typeof large, n: number) => Array.from({ length: n }, (_, i) => ({
    contact_id: `${campaign.id}-${i}`, name: "Previous contact", state: "invite_sent", invited_at: "2026-01-01T00:00:00Z", workspace_campaign: campaign,
  }))
  f.responses.smore_list_linkedin_people = async () => {
    await delayed
    return { items: [...people(small, 8), ...people(past, 15)] }
  }
  const rows = () => f.tree(864).filter(w => w.key?.startsWith("campaignLeads:")).map(w => w.key)
  const expected = ["campaignLeads:large", "campaignLeads:small", "campaignLeads:empty", "campaignLeads:past"]
  await f.mount()
  try {
    rows()
    await flush()
    assert.deepEqual(rows(), expected)
    assert.match(f.words(), /Invited\n—/)
    await f.press("tab", "Leads")
    await f.press("tab", "Dashboard")
    release()
    await flush()
    assert.match(f.words(), /Invited\n132/)
    assert.match(f.words(), /9 people · 1 ready in Outbox/)
    assert.deepEqual(rows(), expected)
    assert.equal(f.sent("smore_list_linkedin_people").length, 1)
    assert.equal(f.sent("smore_get_linkedin_outbound_stats").length, 2)
    f.responses.smore_list_workspace_campaigns = () => ({ items: [past, large, small, empty] })
    f.responses.smore_list_linkedin_people = () => ({ items: [...people(large, 13), ...people(empty, 10)] })
    await f.press("overview")
    await flush()
    assert.match(f.words(), /15 people · 2 ready in Outbox/)
    assert.deepEqual(rows(), expected)
    assert.deepEqual(f.dispatched, [])
  } finally { release(); f.dispose() }
})

test("Dashboard skips saved activity for read-only and incomplete grants", async () => {
  for (const scopes of [blueprint.scopes.slice(0, 3), blueprint.scopes.slice(0, 4)]) {
    const f = await standaloneApproval()
    const secrets = f.ctx.GetService("Secrets")
    Object.assign(secrets, { GetAsync: async () => JSON.stringify({ ...f.saved(), scopes }) })
    const paths = new Set<string>()
    Object.assign(f.ctx.GetService("App"), {
      async ReadDataFileAsync(name: string) { paths.add(name); return null },
      async WriteDataFileAsync(name: string) { paths.add(name); return { ok: true } },
      async DeleteDataFileAsync(name: string) { paths.add(name); return true },
    })
    f.responses.smore_list_workspace_campaigns = () => ({ items: [{ id: "show", name: "Live campaign", status: "active" }] })
    f.responses.smore_list_linkedin_people = () => ({ items: [] })
    await f.mount()
    try {
      f.tree()
      await flush()
      assert.match(f.words(), /Live campaign/)
      await f.press("overview")
      await flush()
      assert.equal(f.sent("smore_list_linkedin_people").length, 2)
      assert.deepEqual([...paths].filter(name => name.startsWith("dashboard-")), [])
      assert.deepEqual(f.dispatched, [])
    } finally { f.dispose() }
  }
})

test("Opening a ready campaign before its workspace ID arrives keeps the same drafts selected", async () => {
  for (const outbox of [false, true]) {
    const f = await standaloneApproval(false)
    const cards = ["Spring", "Winter", "Spring"].map((name, i) => ({
      ...f.lead, profile_url: `${f.lead.profile_url}-${i}`, row_id: `row-${i}`, state: "new", detail: "",
      signal_type: "linkedin_post", observed_at: "2026-01-01T00:00:00Z", pendingCampaign: name, connection_id: f.sender.connection_id,
    }))
    const files = new Map([["smore-linkedin-queue.json", JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), cards } } })]])
    Object.assign(f.ctx.GetService("App"), {
      async ListDataDirAsync() { return [...files.keys()].map(name => ({ name })) },
      async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
      async WriteDataFileAsync(name: string, value: string) { files.set(name, value); return { ok: true } },
    })
    let release!: () => void
    const waiting = new Promise<void>(resolve => { release = resolve })
    const match = { id: "shared", name: "Spring", status: "active" }
    f.responses.smore_list_workspace_campaigns = async () => { await waiting; return { items: [match] } }
    f.responses.smore_list_linkedin_people = () => ({ items: [] })
    await f.mount()
    try {
      f.tree()
      await flush()
      await f.press("campaignLeads:local:Spring")
      assert.equal(f.control("queueLeads:campaign:local:Spring").text, "Open in Outbox (2)")
      if (outbox) await f.press("queueLeads:campaign:local:Spring")
      release()
      await flush()
      if (!outbox) {
        assert.equal(f.control("queueLeads:campaign:shared").text, "Open in Outbox (2)")
        await f.press("queueLeads:campaign:shared")
      }
      assert.equal(f.control("tab-New").label, "New (2)")
      assert.deepEqual(f.tree().filter(w => w.key?.startsWith("showLead:")).map(w => w.key).sort(), ["showLead:row-0", "showLead:row-2"])
      assert.deepEqual(f.dispatched, [])
    } finally { release(); f.dispose() }
  }
})

test("Dashboard puts 800 and 3 local drafts in their own section before four campaigns with invitation history", async () => {
  const f = await standaloneApproval(false)
  const large = "Winter prospects"
  const small = "Design partners"
  const cards = Array.from({ length: 803 }, (_, i) => {
    const name = i < 3 ? small : large
    return { ...f.lead, row_id: `row-${i}`, profile_url: `${f.lead.profile_url}-${i}`, connection_id: f.sender.connection_id,
      list: { id: i < 3 ? "first" : "second", name, member: f.sender.member_urn }, pendingCampaign: name,
      signal_type: "linkedin_post", observed_at: "2026-01-01T00:00:00Z", state: "new", detail: "", ...(i >= 3 && { crm: "Open" }) }
  })
  const files = new Map([["smore-linkedin-queue.json", JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), cards } } })]])
  Object.assign(f.ctx.GetService("App"), {
    async ListDataDirAsync() { return [...files.keys()].map(name => ({ name })) },
    async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string) { files.set(name, value); return { ok: true } },
    async DeleteDataFileAsync(name: string) { return files.delete(name) },
  })
  const campaigns = ["Agency", "Software", "Technology", "Vendors", "Year end"].map((name, i) => ({ name, id: `team-${i}`, status: "active" }))
  const past = [378, 183, 13, 55].flatMap((count, k) => Array.from({ length: count }, (_, i) => ({
    contact_id: `${k}-${i}`, name: "Prior contact", state: "invite_sent", invited_at: "2026-01-01T00:00:00Z",
    workspace_campaign: k < 3 ? campaigns[k] : null,
  })))
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  f.responses.smore_list_workspace_campaigns = () => ({ items: campaigns })
  f.responses.smore_list_linkedin_people = async () => { await waiting; return { items: past } }
  const keys = (group: Widget) => group.children?.map(w => w.key).filter(k => k?.startsWith("campaignLeads:"))
  const check = (loaded: boolean) => {
    for (const width of [470, 1043]) {
      const tree = f.tree(width, 770)
      const groups = tree.filter(w => w.key === "ready-campaigns" || w.key === "other-campaigns")
      assert.deepEqual(groups.map(w => w.label), ["Ready in Outbox", "Other campaigns"])
      assert.equal(tree.some(w => w.text === "Ready"), false)
      assert.equal(tree.find(w => w.text === "1 new reply")?.kind, "text")
      assert.equal(tree.filter(w => w.kind === "badge" && /new repl|in Outbox/.test(w.text ?? "")).length, 0)
      assert.equal(tree.find(w => w.key === "needsReply")?.text, "Open Inbox")
      assert.deepEqual(keys(groups[0]), [`campaignLeads:local:${large}`, `campaignLeads:local:${small}`])
      assert.deepEqual(keys(groups[1]), [...(loaded ? ["campaignLeads:"] : []), ...campaigns.map(c => `campaignLeads:${c.id}`)])
      assert.deepEqual(tree.map(w => w.text).filter(t => t?.includes("ready in Outbox")),
        ["800 people · 800 ready in Outbox", "3 people · 3 ready in Outbox"])
    }
  }
  await f.mount()
  try {
    f.tree()
    await flush()
    check(false)
    release()
    await flush()
    check(true)
    assert.match(f.words(), /378 people/)
    for (const [name, count] of [[large, 800], [small, 3]] as const) {
      await f.press(`campaignLeads:local:${name}`)
      assert.equal(f.control(`queueLeads:campaign:local:${name}`).text, `Open in Outbox (${count})`)
      await f.press(`queueLeads:campaign:local:${name}`)
      assert.equal(f.control("tab-New").label, `New (${count})`)
      await f.press("tab", "Dashboard")
      check(true)
    }
    assert.equal(f.sent("smore_list_linkedin_people").length, 1)
    await f.press("overview")
    await flush()
    check(true)
    assert.equal(f.sent("smore_list_linkedin_people").length, 2)
    await f.press("needsReply")
    assert.ok(f.tree().some(w => w.label === "Open conversation with Sam Lee"))
    await f.press("tab", "Dashboard")
    f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
    await f.press("overview")
    await flush()
    for (const width of [470, 1043]) {
      const tree = f.tree(width, 770)
      assert.equal(tree.find(w => w.text === "803 drafts ready to review")?.kind, "text")
      assert.equal(tree.some(w => w.text === "803 in Outbox" || w.text === "Ready" || w.key === "needsReply"), false)
      assert.equal(tree.find(w => w.key === "tab:Outreach")?.text, "Open Outbox")
    }
    assert.deepEqual(f.dispatched, [])
  } finally { release(); f.dispose() }
})

test("Large Outbox, Leads and Inbox lists build only requested rows while counts and search cover every result", async () => {
  const f = await standaloneApproval(false)
  const cards = Array.from({ length: 803 }, (_, i) => ({ ...f.lead, name: `Example ${i}`, profile_url: `${f.lead.profile_url}-${i}`,
    row_id: `row-${i}`, signal_type: "linkedin_post", observed_at: "2026-01-01T00:00:00Z", connection_id: f.sender.connection_id,
    state: "new", detail: "" }))
  const file = "smore-linkedin-queue.json"
  const serialized = JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), cards } } })
  Object.assign(f.ctx.GetService("App"), {
    async ListDataDirAsync() { return [{ name: file }] },
    async ReadDataFileAsync(name: string) { return name === file ? serialized : null },
  })
  f.responses.smore_list_linkedin_conversations = () => ({ items: Array.from({ length: 220 }, (_, i) => ({
    urn: `conversation-${i}`, recipient_urn: `recipient-${i}`, sender_urn: f.sender.member_urn,
    person: { name: `Member ${i}` }, conversation_state: "waiting_on_us", needs_reply: true,
  })) })
  f.responses.smore_list_linkedin_people = () => ({ items: Array.from({ length: 1222 }, (_, i) => ({
    contact_id: `remote-${i}`, name: `Contact ${i}`, state: "not_contacted",
  })) })
  f.responses.smore_list_workspace_campaigns = () => ({ items: [] })
  const list = (count: number) => {
    const nodes = f.tree()
    assert.ok(nodes.length < 300, `${nodes.length} nodes on first render`)
    const widget = nodes.find(w => w.kind === "virtualList")
    assert.equal(widget?.count, count)
    assert.notEqual(widget?.rowKey?.(0), widget?.rowKey?.(count - 1))
    return widget!.renderRow!(count - 1)
  }
  await f.mount()
  try {
    await f.press("tab", "Outreach")
    const last = list(803)
    assert.equal(last.key, "showLead:row-802")
    assert.equal(f.control("tab-New").label, "New (803)")
    assert.ok(f.words().includes("Review & enroll all new (803)"))
    last.onPress!()
    await flush()
    assert.equal(f.control("edit:row-802").text, "Edit")
    await f.press("showLead")
    f.control("search").editor!.SetText("Example 802")
    assert.match(f.words(), /Example 802/)
    assert.equal(f.control("tab-New").label, "New (1)")
    assert.ok(!f.tree().some(w => w.key === "batch"))
    await f.press("tab", "Leads")
    assert.equal(list(2025).key, "person:contact:remote-1221")
    f.control("search").editor!.SetText("Contact 1221")
    assert.match(f.words(), /Contact 1221/)
    await f.press("tab", "Inbox")
    const conversation = list(220)
    assert.match(conversation.label!, /Member 219/)
    f.control("search").editor!.SetText("Member 219")
    assert.match(f.words(), /Member 219/)
    assert.deepEqual(f.dispatched, [])
  } finally { f.dispose() }
})

test("standalone read-only access can choose a sender without writing a preference", async () => {
  const f = await standaloneApproval()
  const second = { ...f.sender, connection_id: "other", display_name: "Second", member_urn: "urn:li:fsd_profile:other" }
  f.responses.smore_list_linkedin_connections = () => ({ connections: [second, f.sender], connect_url: f.url })
  let writes = 0
  Object.assign(f.ctx.GetService("Workspace"), { async WriteFileAsync() { writes++; return { ok: false } } })
  await f.mount()
  try {
    assert.equal(f.sent("smore_list_linkedin_conversations").length, 0)
    assert.match(f.words(), /Second · View only/)
    await f.press("sender:" + f.sender.connection_id)
    assert.equal(writes, 0)
    assert.match(f.words(), /Sender: Pat Morgan · View only/)
    assert.equal(f.sent("smore_list_linkedin_conversations").length, 1)
    await f.press("tab", "Settings")
    assert.match(f.words(), /Europe\/London/)
    await f.press("tab", "Inbox")
    assert.match(f.words(), /Sam Lee/)
    assert.deepEqual(f.dispatched, [])
  } finally { f.dispose() }
})

test("standalone approval retries failed discovery without asking for an ID or requiring a sender", async () => {
  const f = await standaloneApproval()
  let url = f.url.replace("app.makesmores.com", "example.net")
  f.responses.smore_list_linkedin_connections = () => ({ connections: [], connect_url: url })
  await f.mount()
  try {
    for (const bad of [f.url + "&workspace_id=" + f.workspaceId, f.url.replace("linkedin", "reddit"),
      f.url.replace(f.workspaceId, "bad"), f.url + "#extra", f.url.replace("/app/settings", "/elsewhere"), ""]) {
      assert.equal(f.saved().workspace, "")
      assert.doesNotMatch(f.words(), /workspace ID/i)
      url = bad
      await f.press("choose")
    }
    assert.equal(f.saved().workspace, "")
    assert.ok(f.calls.every(r => r.json.params.name === "smore_list_linkedin_connections"))
    url = f.url
    await f.press("choose")
    assert.equal(f.saved().workspace, f.workspaceId)
    assert.equal(f.sent("smore_list_linkedin_conversations").length, 0)
    assert.match(f.words(), /Connect LinkedIn/)
  } finally { f.dispose() }
})

async function windowTest(run: (f: ReturnType<typeof desktop>) => Promise<void>, limited = false,
    queueSessions: (f: Desktop) => string[] = f => [f.session]) {
  return mountedWindow(async f => {
    const list = await f.turn()
    assert.equal(list.ok, true)
    const allowed = limited ? ["smore_list_linkedin_connections", "smore_get_linkedin_activity_policy", "smore_list_linkedin_people",
      "smore_list_linkedin_account_campaigns", "smore_list_linkedin_campaign_recipients", "smore_list_workspace_campaigns",
      "smore_list_linkedin_conversations", "smore_get_linkedin_conversation", "smore_list_linkedin_templates",
      "smore_preview_linkedin_template", "smore_get_linkedin_automation_defaults"] : [...chatTools]
    assert.deepEqual(list.value.map((t: { name: string }) => t.name).sort(), allowed.sort())
    await run(f)
  }, limited, queueSessions)
}

async function mountedWindow(run: (f: Desktop) => Promise<void>, limited: boolean, queueSessions: (f: Desktop) => string[] = f => [f.session]) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "ollie-window-")))
  const previous = Object.getOwnPropertyDescriptor(globalThis, "task")
  Object.defineProperty(globalThis, "task", { configurable: true, value: {
    spawn: (fn: () => Promise<void>) => { void fn() }, defer: (fn: () => Promise<void>) => { void Promise.resolve().then(fn) },
    wait: async () => {}, delay: () => ({ cancel() {} }),
  } })
  const f = desktop(directory, limited)
  try {
    const setup = await loadPanel()
    setup(f.ctx)
    await flush()
    assert.equal(f.peer().workspaceId, f.workspaceId)
    assert.equal(f.peer().profile, f.profile)
    await run(f)
    for (const call of f.calls) {
      assert.equal(call.url, f.resource)
      assert.equal(call.headers?.Authorization, `Bearer ${f.access}`)
      assert.equal(call.headers?.["X-Workspace-ID"], f.workspaceId)
    }
    for (const kind of ["queue", "settings", "icp"]) if (existsSync(f.path(kind))) {
      const file = read(f.path(kind))
      assert.equal(statSync(f.path(kind)).mode & 0o777, 0o600)
      assert.ok(!file.includes(f.access))
      assert.ok(!file.includes(f.refresh))
      assert.deepEqual(Object.keys(JSON.parse(file).sessions), kind === "queue" ? queueSessions(f) : [f.session])
    }
  } finally {
    f.dispose()
    if (previous) Object.defineProperty(globalThis, "task", previous)
    else Reflect.deleteProperty(globalThis, "task")
    rmSync(directory, { recursive: true, force: true })
  }
}

for (const mode of ["warm", "delayed", "unavailable", "partial", "limited", "disconnect", "refused", "late refusal", "deadline", "suspended"]) {
  test(`chat discovery during catalog refresh: ${mode}`, () => mountedWindow(async f => {
    const http = f.ctx.GetService("Http")
    const fetch = http.FetchAsync
    const waits: number[] = []
    let resume!: () => void
    let cold = mode !== "warm" && mode !== "limited"
    const lookup = "smore_lookup_linkedin_post_comments"
    Object.assign(task, { async wait(seconds: number) {
      waits.push(seconds)
      if (mode === "disconnect") await new Promise<void>(resolve => { resume = resolve })
      if (mode === "delayed" && waits.length === 2) cold = false
      if (mode === "suspended") Date.now = () => now() + 91000
    } })
    Object.assign(http, { async FetchAsync(request: HttpRequest) {
      if (request.json?.method !== "tools/list") return fetch(request)
      f.calls.push(request)
      if (mode === "refused" || (mode === "late refusal" && waits.length)) return { status: 403 }
      const { id } = request.json
      const names = [...chatTools, "smore_lookup_x_profile", "smore_get_draft", "smore_submit_linkedin_message"]
      const tools = names.filter(name => !cold || !chatTools.has(name) || !name.startsWith("smore_lookup_") ||
        (mode === "partial" && name === lookup)).map(name => ({ name, inputSchema: { type: "object" } }))
      return { status: 200, ok: true, json: { id, jsonrpc: "2.0", result: { tools } } }
    } })
    const listings = () => f.calls.filter(r => r.json.method === "tools/list").length
    const research = (list: { name: string }[]) => list.filter(t => t.name.startsWith("smore_lookup_"))
    const now = Date.now
    const id = f.start()
    try {
      if (mode === "deadline") Date.now = () => now() + 91000
      await flush()
    } finally { Date.now = now }
    if (mode === "disconnect") {
      assert.equal(listings(), 2)
      assert.equal(typeof resume, "function")
      f.peer().disconnect()
      resume()
      await flush()
      assert.equal(f.peer().take(id), null)
      assert.equal(listings(), 2)
      return
    }
    const answer = JSON.parse(f.peer().take(id)!)
    if (mode === "refused" || mode === "late refusal") {
      assert.equal(answer.ok, false)
      assert.deepEqual(waits, mode === "refused" ? [] : [1])
      assert.equal(listings(), 2 + waits.length)
      return
    }
    assert.ok(answer.ok)
    assert.ok(answer.value.every((t: { name: string }) => chatTools.has(t.name)))
    const count = mode === "partial" ? 1 : ["warm", "delayed"].includes(mode) ? 42 : 0
    assert.equal(research(answer.value).length, count)
    const delays: Record<string, number[]> = { delayed: [1, 2], unavailable: [1, 2, 4, 8], suspended: [1] }
    assert.deepEqual(waits, delays[mode] ?? [])
    assert.equal(listings(), mode === "suspended" ? 2 : 2 + waits.length)
    if (!count && mode !== "limited") {
      assert.equal((await f.turn(lookup)).error, "missing_scope")
      cold = false
      f.peer().disconnect()
      const fresh = await f.turn()
      assert.equal(research(fresh.value).length, 42)
    }
    assert.ok(f.calls.every(r => !r.json.params.name?.startsWith("smore_lookup_")))
    if (mode !== "limited") {
      assert.ok((await f.turn(lookup)).ok)
      assert.equal(f.sent(lookup).length, 1)
    }
    assert.equal(f.dispatched.length, 0)
  }, mode === "limited"))
}

test("the chat header toggles the local LinkedIn panel only for the current session, even when signed out", () => windowTest(async f => {
  assert.equal(f.header(), null)
  f.route(false)
  const button = f.header()!
  assert.equal(button.text, blueprint.slash)
  assert.equal(f.header({ compact: true })?.label, `Toggle ${blueprint.name}`)
  for (const props of [{ server: "remote" }, { active: false }, { directory: "/elsewhere" }, { sessionId: "another" }]) {
    assert.equal(f.header(props), null)
  }
  button.onPress!()
  f.route(true)
  button.onPress!()
  assert.deepEqual(f.toggles, ["main"])
  f.route(false)
  await f.press("tab", "Settings")
  await f.press("signOut")
  f.header()!.onPress!()
  assert.deepEqual(f.toggles, ["main", "main"])
  assert.ok(f.words().includes("Sign in to S’more"))
}))

test("a sender requiring verification cannot stage outreach and the workspace connection link is available", () => windowTest(async f => {
  await f.press("tab", "Outreach")
  const connect_url = `https://app.makesmores.com/app/settings?platform=linkedin&workspace_id=${f.workspaceId}`
  f.responses.smore_list_linkedin_connections = () => ({ connect_url, connections: [
    { ...f.sender, status: "human_required", state: "connected", can_send: false },
  ] })
  await f.press("tick")
  assert.ok(f.words().includes("No LinkedIn sender connected"))
  assert.equal(f.badges.at(-1), 0)
  await f.press("connect")
  assert.deepEqual(f.links, [connect_url])
  const icp = { connection_id: f.sender.connection_id, icp: "Designers", signals: ["hiring"], sequence_preferences: "Short" }
  assert.equal((await f.turn("ollie_save_icp", icp)).error, "connection_required")
  assert.equal(existsSync(f.path("icp")), false)
  assert.equal(f.dispatched.length, 0)
}))

test("limited sign-in reads a stored thread and disables writes, drafting and discovery", () => windowTest(async f => {
  f.route(false)
  assert.ok(f.words().includes("Read-only session"))
  assert.ok(f.words().includes("View only"))
  for (const name of ["smore_lookup_linkedin_post_comments", "smore_draft_linkedin_message"]) {
    assert.equal((await f.turn(name, { idempotency_key: "draft-003" })).error, "missing_scope")
    assert.deepEqual(f.sent(name), [])
  }
  await f.press("tab", "Inbox")
  await f.press("refresh")
  assert.ok(f.words().includes("Showing stored conversations"))
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  assert.ok(f.words().includes("Are you free on Monday?"))
  for (const key of ["reply", "dictate", "mark:done", "mark:waiting_on_us"]) {
    const button = f.tree().find(w => w.key === key && w.onPress)
    assert.equal(button?.disabled, true)
    button!.onPress!()
  }
  await flush()
  assert.deepEqual(f.sent("smore_mark_linkedin_conversation"), [])
  assert.equal(f.dispatched.length, 0)
  assert.equal(existsSync(f.path("queue")), false)
}, true))

test("signed-in background staging binds evidence and saves approvals in the member folder across session changes", () => windowTest(async f => {
  const { connection_id } = f.sender
  f.route(false)
  const icp = { connection_id, icp: "London designers", signals: ["hiring"], sequence_preferences: "Short" }
  assert.deepEqual(await f.turn("ollie_save_icp", icp), { ok: true, value: { saved: true } })
  assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], icp)
  assert.equal(f.badges.at(-1), 1)
  const observed = await f.turn("smore_lookup_linkedin_post_comments", {})
  const { signal_type, observed_at } = observed.value
  const card = { ...f.lead, signal_type, observed_at }
  f.route(true)
  const stage = (lead: object) => f.turn("ollie_stage_leads", { connection_id, leads: [lead] })
  assert.equal((await stage({ ...card, signal_summary: "Invented" })).error, "invalid_row")
  assert.deepEqual((await stage(card)).value, { staged: 1, skipped: 0 })
  assert.deepEqual((await stage(card)).value, { staged: 0, skipped: 1 })
  assert.deepEqual(f.sent("smore_list_linkedin_people").map(a => a.cursor), [undefined, "another-page", undefined, "another-page"])
  assert.equal(f.badges.at(-1), 2)
  await f.press("tab", "Outreach")
  const id = f.queue().cards[0].row_id
  await f.press(`showLead:${id}`)
  assert.ok(f.words().includes(card.signal_summary))
  await f.press("source")
  assert.deepEqual(f.links, [card.source_url])
  await f.press(`edit:${id}`)
  const note = f.control("note:input").editor!
  assert.equal(note.Text(), card.invitation_note)
  note.SetText("Sam, how are the two design roles going?")
  await f.press("save")
  await f.press("showLead")
  await f.press("batch")
  for (const expected of ["Review & enroll", f.sender.display_name, "1 recipient", "65 invitations per week", f.policy.time_zone,
    "Sam, how are the two design roles going?", card.first_message]) assert.ok(f.words().includes(expected))
  f.route(false)
  await flush()
  assert.equal(f.dispatched.length, 0)
  await f.press(`showLead:${id}`)
  await f.press(`enroll:${id}`)
  await f.press("confirm")
  assert.equal(f.dispatched[0].cards[0].state, "checking")
  assert.equal(f.dispatched[0].enrollments[0].sender_urn, f.sender.member_urn)
  assert.deepEqual(f.dispatched[0].enrollments[0].request, f.sent("smore_append_linkedin_campaign")[0])
  await f.press("reload")
  await f.press("tab", "Outreach")
  await f.press("check")
  assert.equal(f.queue().cards[0].state, "checking")
  assert.equal(f.sent("smore_append_linkedin_campaign").length, 1)
  f.peer().disconnect()
  assert.equal((await f.turn("ollie_stage_leads", { connection_id, leads: [card] })).error, "signed_out")
  await f.turn()
  assert.equal((await stage(card)).error, "invalid_row")
}))

test("a sourced first name and employer are visible before enrollment, and an empty personal message preserves automation", () => windowTest(async f => {
  const { connection_id } = f.sender
  const { profile_url, company } = f.lead
  f.responses.smore_lookup_people_search = () => ({ people: [{ profile_url, first_name: "Sam", company }] })
  await f.turn("smore_lookup_people_search")
  const { signal_type, observed_at } = (await f.turn("smore_lookup_linkedin_post_comments")).value
  const card = { ...f.lead, signal_type, observed_at, first_name: "Invented", first_message: "" }
  assert.deepEqual((await f.turn("ollie_stage_leads", { connection_id, leads: [card] })).value, { staged: 1, skipped: 0 })
  assert.equal(f.queue().cards[0].first_name, "Sam")
  await f.press("tab", "Outreach")
  await f.press("batch")
  assert.ok(f.words().includes("Add to workspace contacts if new: Sam · Oak"))
  assert.ok(f.words().includes("Previously approved account messages or sequences may still run."))
  assert.equal(f.dispatched.length, 0)
  await f.press("confirm")
  const [submitted] = f.dispatched[0].enrollments[0].request.rows as Record<string, unknown>[]
  assert.equal(submitted.first_name, "Sam")
  assert.equal(submitted.company, "Oak")
  assert.equal(submitted.first_message, "")
  assert.deepEqual(f.dispatched[0].enrollments[0].request, f.sent("smore_append_linkedin_campaign")[0])
}))

test("staging requires a successful saved preview with a real person and complete merge fields", () => windowTest(async f => {
  const args = { connection_id: f.sender.connection_id, defaults_revision: f.defaults.revision }
  const tool = "smore_preview_linkedin_template"
  const preview = { name: "after_accept", person_id: f.person_id }
  const original = f.responses[tool]
  assert.equal((await f.turn(tool, { ...preview, text: "Unsaved" })).ok, true)
  assert.equal((await f.turn("ollie_stage_sequence", args)).error, "revision_conflict")
  for (const invalid of [{ missing: ["company"] }, { over_limit: true }, { revision: 0 }, { text: "" }, { person_id: "other" }]) {
    f.responses[tool] = original
    assert.equal((await f.turn(tool, preview)).ok, true)
    f.responses[tool] = a => ({ ...original(a) as object, ...invalid })
    assert.equal((await f.turn(tool, preview)).ok, true)
    assert.equal((await f.turn("ollie_stage_sequence", args)).error, "revision_conflict")
  }
  assert.deepEqual(f.sent("smore_list_linkedin_templates"), [])
  assert.equal(existsSync(f.path("queue")), false)
}))

test("chat cannot send, choose another sender, read arbitrary drafts or apply defaults; sequence review loads exact revisions", () => windowTest(async f => {
  const { connection_id, member_urn } = f.sender
  const args = { connection_id, defaults_revision: f.defaults.revision }
  for (const tool of ["smore_apply_linkedin_automation", "smore_submit_linkedin_message", "smore_append_linkedin_campaign",
    "smore_create_linkedin_campaign", "smore_submit_linkedin_outreach", "smore_get_draft", "smore_choose_draft"]) {
    assert.equal((await f.turn(tool, args)).ok, false)
    assert.deepEqual(f.sent(tool), [])
  }
  assert.equal((await f.turn("smore_list_linkedin_connections", {}, { workspaceId: "another" })).error, "signed_out")
  assert.equal((await f.turn("smore_list_linkedin_connections", {}, { sessionId: "ses_camp_team_01ff_scout" })).error, "signed_out")
  const draft = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-001" }
  assert.equal((await f.turn("smore_draft_linkedin_message", { ...draft, sender_urn: member_urn })).error, "account_forbidden")
  await f.press("tab", "Settings")
  assert.ok(f.words().includes("7 / 100 confirmed sends"))
  await f.press("learning")
  assert.equal((await f.turn("smore_draft_linkedin_message", { ...draft, learning_threshold: 1 })).value.state, "ready")
  assert.deepEqual(f.sent("smore_draft_linkedin_message"), [draft])
  assert.deepEqual(f.sent("smore_get_draft"), [{ draft_id: "private-draft" }])
  f.sender.confirmed_linkedin_sends_count = 100
  await f.press("tab", "Outreach")
  await f.press("tick")
  const next = { ...draft, idempotency_key: "draft-002" }
  await f.turn("smore_draft_linkedin_message", next)
  assert.deepEqual(f.sent("smore_draft_linkedin_message")[1], { ...next, sender_urn: member_urn, learning_threshold: 100 })
  assert.equal((await f.turn("ollie_stage_sequence", args)).error, "revision_conflict")
  assert.equal((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok, true)
  assert.equal((await f.turn("ollie_stage_sequence", { ...args, defaults_revision: 42 })).error, "revision_conflict")
  assert.deepEqual((await f.turn("ollie_stage_sequence", args)).value, { staged: true, defaults_revision: 8 })
  const review = f.queue().activations[0].review
  assert.deepEqual(f.defaults.steps, review.steps)
  assert.deepEqual(f.sent("smore_preview_linkedin_template").slice(1), review.steps.map(name =>
    ({ name, person_id: f.person_id, text: review.templates[name] })))
  await f.press("sequence:8")
  for (const copy of ["Approve sequence", "30 seconds", "3600 seconds", ...Object.values(review.templates), ...Object.values(review.previews)]) {
    assert.ok(f.words().includes(copy!))
  }
  await f.press("cancel")
  assert.equal(f.dispatched.length, 0)
  await f.press("sequence:8")
  await f.press("confirm")
  assert.equal(f.dispatched[0].activations[0].state, "checking")
  assert.ok(f.dispatched[0].activations[0].key)
  assert.deepEqual(f.sent("smore_apply_linkedin_automation"), [{ defaults_revision: 8, account_ids: [connection_id] }])
  assert.equal(f.queue().activations[0].state, "applied")
}))

test("senders without a confirmed count can use outreach and inbox without submitting learning fields", () => windowTest(async f => {
  f.route(false)
  await f.press("tab", "Settings")
  await f.press("learning")
  const { confirmed_linkedin_sends_count: _, ...sender } = f.sender
  const original = f.responses.smore_list_linkedin_connections
  f.responses.smore_list_linkedin_connections = () => ({ connections: [sender] })
  await f.press("tab", "Outreach")
  await f.press("tick")
  await f.press("tab", "Settings")
  assert.ok(f.words().includes("Learning is unavailable"))
  assert.ok(!f.words().includes("0 / 100 confirmed sends"))
  assert.equal(f.control("learning").checked, true)
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([sender.member_urn, "urn:li:conversation:sam", ""]))
  f.control("reply:input").editor!.SetText("Monday works.")
  await f.press("reply")
  assert.ok(f.words().includes("Learning is off"))
  await f.press("confirm")
  const [reply] = f.sent("smore_submit_linkedin_message")
  assert.ok(!Object.hasOwn(reply, "voice_confirmation"))
  const observed = await f.turn("smore_lookup_linkedin_post_comments")
  const { signal_type, observed_at } = observed.value
  const lead = { ...f.lead, signal_type, observed_at }
  const { connection_id } = sender
  assert.deepEqual((await f.turn("ollie_stage_leads", { connection_id, leads: [lead] })).value, { staged: 1, skipped: 0 })
  await f.press("tab", "Outreach")
  await f.press("batch")
  assert.ok(f.words().includes("Learning is off"))
  await f.press("confirm")
  const [row] = f.sent("smore_append_linkedin_campaign")[0].rows
  assert.ok(!Object.hasOwn(row, "voice_confirmation"))
  assert.ok(!Object.hasOwn(row, "signal_context"))
  await f.press("tab", "Settings")
  await f.press("learning")
  const toggle = f.tree().find(w => w.key === "learning" && w.onChange)
  assert.equal(toggle?.disabled, true)
  toggle!.onChange!({ value: "true" })
  await flush()
  assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled, false)
  f.sender.confirmed_linkedin_sends_count = 0
  f.responses.smore_list_linkedin_connections = original
  await f.press("tab", "Outreach")
  await f.press("tick")
  await f.press("tab", "Settings")
  assert.ok(f.words().includes("0 / 100 confirmed sends"))
  assert.equal(f.control("learning").checked, false)
}))

test("targeting preferences cannot lower the active learning threshold or enable personalized drafting", () => windowTest(async f => {
  f.route(false)
  await f.press("tab", "Settings")
  await f.press("learning")
  const icp = { connection_id: f.sender.connection_id, icp: "London designers", signals: ["hiring"], sequence_preferences: "Short", threshold: 1 }
  assert.equal((await f.turn("ollie_save_icp", icp)).ok, true)
  assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], icp)
  assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningThreshold, 100)
  assert.ok(f.words().includes("7 / 100 confirmed sends"))
  const draft = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-003" }
  assert.equal((await f.turn("smore_draft_linkedin_message", draft)).value.state, "ready")
  assert.deepEqual(f.sent("smore_draft_linkedin_message"), [draft])
}))

test("slow suggestions resume from this session’s receipt without another paid submission", () => windowTest(async f => {
  const tool = "smore_draft_linkedin_message"
  const input = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-slow" }
  const receipt = { draft_id: "slow" }
  const started = { ...receipt, platform: "linkedin", type: "invite", state: "queued", poll_after_s: 125 }
  f.responses[tool] = () => started
  f.responses.smore_get_draft = () => ({ ...started, state: "ready", options: [{ body: "Are you hiring, Sam?" }] })
  assert.equal((await f.turn("ollie_check_draft", receipt)).ok, false)
  assert.equal((await f.turn(tool, input)).value.state, "queued")
  assert.equal((await f.turn("ollie_check_draft", { draft_id: "other" })).ok, false)
  assert.equal((await f.turn("ollie_check_draft", { ...receipt, sender_urn: f.sender.member_urn })).ok, false)
  assert.equal((await f.turn("ollie_check_draft", receipt)).value.state, "queued")
  assert.deepEqual(f.sent("smore_get_draft"), [])
  const now = Date.now
  Date.now = () => now() + 126000
  try {
    const result = await f.turn("ollie_check_draft", receipt)
    assert.equal(result.value.options[0].body, "Are you hiring, Sam?")
    assert.equal((await f.turn("ollie_check_draft", receipt)).ok, false)
    assert.deepEqual(f.sent(tool), [input])
    assert.deepEqual(f.sent("smore_get_draft"), [receipt])
    f.responses[tool] = () => ({ ...started, state: "ready" })
    assert.equal((await f.turn(tool, input)).value.options[0].body, "Are you hiring, Sam?")
    assert.deepEqual(f.sent("smore_get_draft"), [receipt, receipt])
  } finally { Date.now = now }
}))

test("checking a personal suggestion stops when learning is disabled or the bridge disconnects", () => windowTest(async f => {
  const input = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-wait" }
  const receipt = { draft_id: "waiting" }
  f.responses.smore_draft_linkedin_message = () => ({ ...receipt, platform: "linkedin", type: "invite", state: "writing", poll_after_s: 125 })
  f.sender.confirmed_linkedin_sends_count = 100
  await f.press("tab", "Outreach")
  await f.press("tick")
  await f.press("tab", "Settings")
  await f.press("learning")
  assert.equal((await f.turn("smore_draft_linkedin_message", input)).value.state, "writing")
  await f.press("learning")
  assert.equal((await f.turn("ollie_check_draft", receipt)).ok, false)
  await f.press("learning")
  assert.equal((await f.turn("ollie_check_draft", receipt)).ok, false)
  assert.equal((await f.turn("smore_draft_linkedin_message", input)).value.state, "writing")
  f.peer().disconnect()
  await flush()
  assert.equal((await f.turn()).ok, true)
  assert.equal((await f.turn("ollie_check_draft", receipt)).ok, false)
  assert.deepEqual(f.sent("smore_get_draft"), [])
}))

test("Camp keeps research available below the writing minimum without generating or staging copy", () => windowTest(async f => {
  const write = "smore_draft_linkedin_message"
  f.responses.smore_list_linkedin_campaign_recipients = () => ({ items: [] })
  assert.equal((await f.turn(write, { type: "invite", idempotency_key: "early", source_text: "Test" })).error, "account_forbidden")
  assert.deepEqual(f.sent(write), [])
  assert.equal((await stageSam(f)).error, "account_forbidden")
  const { signal_type, observed_at } = (await f.turn("smore_lookup_linkedin_post_comments")).value
  const lead = { ...f.lead, signal_type, observed_at, invitation_note: "", first_message: "" }
  assert.equal((await f.turn("ollie_stage_leads", { connection_id: f.sender.connection_id, leads: [lead] })).value.staged, 1)
  assert.equal(f.queue().cards[0].invitation_note, "")
  assert.equal(f.queue().cards[0].first_message, "")
  assert.deepEqual(f.sent("smore_append_linkedin_campaign"), [])
}))

test("a stale preferences file cannot enable learning in memory", () => windowTest(async f => {
  f.route(false)
  f.sender.confirmed_linkedin_sends_count = 150
  await f.press("tab", "Outreach")
  await f.press("tick")
  await f.press("tab", "Settings")
  await f.press("cadence")
  const path = f.path("settings")
  const before = read(path) + "\n"
  writeFileSync(path, before)
  await f.press("learning")
  assert.ok(f.words().includes("Couldn’t save preferences"))
  assert.equal(f.control("learning").checked, false)
  assert.equal(read(path), before)
  const draft = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-004" }
  assert.equal((await f.turn("smore_draft_linkedin_message", draft)).value.state, "ready")
  assert.deepEqual(f.sent("smore_draft_linkedin_message"), [draft])
}))

test("a stale confirmed count cannot enable learning or personalize a new suggestion", () => windowTest(async f => {
  await f.press("tab", "Outreach")
  f.sender.confirmed_linkedin_sends_count = 100
  await f.press("tick")
  await f.press("tab", "Settings")
  const { confirmed_linkedin_sends_count: _, ...sender } = f.sender
  const original = f.responses.smore_list_linkedin_connections
  const unavailable = () => ({ connections: [sender] })
  f.responses.smore_list_linkedin_connections = unavailable
  await f.press("learning")
  assert.equal(f.tree().find(w => w.key === "learning" && w.onChange)?.disabled, true)
  assert.equal(existsSync(f.path("settings")), false)
  f.responses.smore_list_linkedin_connections = original
  await f.press("tab", "Outreach")
  await f.press("tick")
  await f.press("tab", "Settings")
  await f.press("learning")
  assert.equal(f.control("learning").checked, true)
  f.responses.smore_list_linkedin_connections = unavailable
  const draft = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-lost-count" }
  assert.equal((await f.turn("smore_draft_linkedin_message", draft)).value.state, "ready")
  assert.deepEqual(f.sent("smore_draft_linkedin_message"), [draft])
  assert.ok(f.words().includes("Learning is unavailable"))
  assert.equal(f.control("learning").checked, true)
  await f.press("learning")
  assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled, false)
}))

for (const count of [0, 99, 100]) {
  test(`the first draft after 99 confirmed sends uses the current count of ${count}`, () => windowTest(async f => {
    const tool = "smore_draft_linkedin_message"
    const list = "smore_list_linkedin_connections"
    f.sender.confirmed_linkedin_sends_count = 99
    await f.press("tab", "Settings")
    await f.press("learning")
    assert.match(f.words(), /99 \/ 100 confirmed sends/)
    const reads = f.sent(list).length
    f.sender.confirmed_linkedin_sends_count = count
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-current" }
    f.responses[tool] = () => ({ type: "invite", draft_id: "current", platform: "linkedin", state: "ready", options: [] })
    assert.ok((await f.turn(tool, args)).ok)
    assert.deepEqual(f.sent(tool), [count < 100 ? args : { ...args, sender_urn: f.sender.member_urn, learning_threshold: 100 }])
    assert.equal(f.sent(list).length, reads + 1)
    assert.ok(f.words().includes(`${count} / 100 confirmed sends`))
  }))
}

for (const source of ["hourly", "chat"]) for (const change of ["same", "other member", "other connection", "missing count", "below threshold"]) {
  test(`draft count overlaps ${source} sender verification: ${change}`, () => windowTest(async f => {
    const tool = "smore_draft_linkedin_message"
    const list = "smore_list_linkedin_connections"
    f.sender.confirmed_linkedin_sends_count = 99
    await f.press("tab", "Settings")
    await f.press("learning")
    const hourly = await hourlyTick(f)
    const reads = f.sent(list).length
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-overlap" }
    const sender = { ...f.sender, confirmed_linkedin_sends_count: 100 }
    f.responses[tool] = () => ({ type: "invite", draft_id: "overlap", platform: "linkedin", state: "ready", options: [] })
    let release!: () => void
    f.responses[list] = () => new Promise(resolve => { release = () => resolve({ connections: [sender] }) })
    const id = f.start(tool, args)
    await flush()
    assert.equal(typeof release, "function")
    const latest = { ...sender, confirmed_linkedin_sends_count: change === "missing count" ? undefined : change === "below threshold" ? 99 : 100 }
    if (change === "other member") latest.member_urn = "urn:li:fsd_profile:replacement"
    if (change === "other connection") latest.connection_id = "replacement"
    f.responses[list] = () => ({ connections: [latest] })
    try {
      if (source === "hourly") await hourly()
      else assert.ok((await f.turn(list)).ok)
    } finally { release(); await flush() }
    assert.equal(f.sent(list).length, reads + 2)
    const answer = JSON.parse(f.peer().take(id)!)
    if (change.startsWith("other")) {
      assert.equal(answer.error, "connection_required")
      assert.deepEqual(f.sent(tool), [])
    } else {
      assert.equal(answer.ok, true, answer.error)
      assert.deepEqual(f.sent(tool), [change === "same" ? { ...args, sender_urn: sender.member_urn, learning_threshold: 100 } : args])
      assert.ok(f.words().includes(change === "missing count" ? "Learning is unavailable" : `${latest.confirmed_linkedin_sends_count} / 100 confirmed sends`))
    }
  }))
}

async function observeSender(f: Desktop, change: string) {
  const tool = "smore_list_linkedin_connections"
  const sender = { ...f.sender }
  if (change === "member" || change === "restored") sender.member_urn = "urn:li:fsd_profile:replacement"
  if (change === "connection") sender.connection_id = "replacement"
  if (change === "renamed") sender.display_name = "Different name"
  if (change === "disconnected") sender.status = "disconnected"
  if (change === "permission") sender.can_send = false
  f.responses[tool] = () => ({ connections: change === "duplicate" ? [sender, sender] : [sender] })
  assert.ok((await f.turn(tool)).ok)
  if (change === "restored") await observeSender(f, "same")
}

for (const change of ["same", "member", "connection", "disconnected", "duplicate"]) {
  test(`newer chat sender during the last generic draft preference check: ${change}`, () => windowTest(async f => {
    const tool = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-low" }
    await f.press("tab", "Settings")
    await f.press("learning")
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    const paused = gate()
    let checking = false
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      if (JSON.parse(spec.stdin!).name === "settings") {
        checking = true
        await paused.wait
      }
      return run(spec)
    } })
    const pending = f.start(tool, args)
    try {
      await flush()
      assert.equal(checking, true)
      await observeSender(f, change)
    } finally { paused.release(); await flush() }
    assert.equal(JSON.parse(f.peer().take(pending)!).ok, change === "same")
    assert.deepEqual(f.sent(tool), change === "same" ? [args] : [])
    assert.equal(f.sent("smore_get_draft").length, change === "same" ? 1 : 0)
  }))

  test(`newer chat sender before a draft with learning off: ${change}`, () => windowTest(async f => {
    const tool = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "generic" }
    await observeSender(f, change)
    assert.equal((await f.turn(tool, args)).ok, change === "same")
    assert.deepEqual(f.sent(tool), change === "same" ? [args] : [])
  }))
}

for (const change of ["same", "member", "connection", "disconnected", "duplicate", "permission", "renamed", "restored"]) {
  test(`newer chat sender during ordinary reply verification: ${change}`, () => windowTest(async f => {
    const list = "smore_list_linkedin_connections"
    const submit = "smore_submit_linkedin_message"
    await reviewSam(f)
    const checking = gate()
    let started = false
    f.responses[list] = async () => {
      started = true
      await checking.wait
      return { connections: [f.sender] }
    }
    try {
      await f.press("confirm")
      assert.equal(started, true)
      await observeSender(f, change)
    } finally { checking.release(); await flush() }
    assert.equal(f.sent(submit).length, change === "same" ? 1 : 0)
    assert.equal(existsSync(f.path("queue")), change === "same")
    if (change !== "same") assert.match(f.words(), /sender or approval changed/)
  }))
}

async function reviewAction(f: Desktop, action: string) {
  if (action === "reply") {
    await reviewSam(f)
    return "smore_submit_linkedin_message"
  }
  await f.press("tab", "Outreach")
  if (action === "enrollment") {
    assert.equal((await stageSam(f)).value.staged, 1)
    await f.press("batch")
    return "smore_append_linkedin_campaign"
  }
  const args = { connection_id: f.sender.connection_id, defaults_revision: f.defaults.revision }
  assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
  assert.ok((await f.turn("ollie_stage_sequence", args)).value.staged)
  await f.press("sequence:8")
  return "smore_apply_linkedin_automation"
}

for (const action of ["reply", "enrollment", "sequence"]) for (const phase of ["lock", "renewal"]) {
  for (const change of ["same", "member", "restored"]) {
    test(`newer chat sender during ordinary ${action} ${phase}: ${change}`, () => windowTest(async f => {
      const tool = await reviewAction(f, action)
      const prior = existsSync(f.path("queue")) ? f.queue() : blank()
      const seen = gate()
      let held = false
      const service = f.ctx.GetService("Process")
      const run = service.RunAsync
      if (phase === "lock") Object.assign(service, { async RunAsync(spec: ProcessSpec) {
        const result = await run(spec)
        if (JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") {
          held = true
          await seen.wait
        }
        return result
      } })
      const renewal = phase === "renewal" ? renewOn(f, tool, async () => { held = true; await seen.wait }) : undefined
      try {
        await f.press("confirm")
        assert.equal(held, true)
        assert.match(JSON.stringify(f.queue()), /checking/)
        assert.deepEqual(f.sent(tool), [])
        await observeSender(f, change)
      } finally { seen.release(); await flush() }
      assert.equal(f.sent(tool).length, change === "same" ? 1 : 0)
      if (renewal) {
        assert.equal(renewal.renewals(), 1)
        assert.equal(renewal.attempts.length, change === "same" ? 2 : 1)
        if (change === "same") assert.deepEqual(renewal.attempts[1].json, renewal.attempts[0].json)
      }
      if (change !== "same") {
        assert.deepEqual(f.queue(), prior)
        f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender] })
        await f.press("reload")
        assert.deepEqual(f.queue(), prior)
        assert.deepEqual(f.sent(tool), [])
      }
    }))
  }
}

for (const stage of ["draft", "poll"]) for (const change of ["member", "restored", "same"]) {
  test(`newer chat sender during generic ${stage} renewal: ${change}`, () => windowTest(async f => {
    const draft = "smore_draft_linkedin_message"
    const read = "smore_get_draft"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-renewal" }
    const renewal = renewOn(f, stage === "draft" ? draft : read, () => observeSender(f, change))
    const id = f.start(draft, args)
    await flush()
    await renewal.renewed()
    await flush()
    assert.equal(renewal.renewals(), 1)
    assert.equal(JSON.parse(f.peer().take(id)!).ok, change === "same")
    assert.equal(renewal.attempts.length, change === "same" ? 2 : 1)
    assert.deepEqual(f.sent(draft), change === "same" || stage === "poll" ? [args] : [])
    assert.equal(f.sent(read).length, change === "same" ? 1 : 0)
    if (change === "same") assert.deepEqual(renewal.attempts[1].json, renewal.attempts[0].json)
  }))
}

test("a pending personal suggestion stays private if the confirmed count vanishes before polling", () => windowTest(async f => {
  await f.press("tab", "Outreach")
  const tool = "smore_draft_linkedin_message"
  f.sender.confirmed_linkedin_sends_count = 100
  await f.press("tick")
  await f.press("tab", "Settings")
  await f.press("learning")
  const receipt = { draft_id: "personal" }
  const input = { type: "invite", source_text: "Sam, are you hiring?", idempotency_key: "draft-private" }
  f.responses[tool] = () => ({ ...receipt, platform: "linkedin", type: "invite", state: "queued", poll_after_s: 130 })
  assert.equal((await f.turn(tool, input)).value.state, "queued")
  const { confirmed_linkedin_sends_count: _, ...sender } = f.sender
  f.responses.smore_list_linkedin_connections = () => ({ connections: [sender] })
  const now = Date.now
  Date.now = () => now() + 131000
  try {
    assert.equal((await f.turn("ollie_check_draft", receipt)).ok, false)
    assert.deepEqual(f.sent("smore_get_draft"), [])
    assert.equal(f.sent(tool).length, 1)
  } finally { Date.now = now }
}))

test("a replaced sender between review and confirmation stops the reply before any write", () => windowTest(async f => {
  f.route(false)
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  f.control("reply:input").editor!.SetText("Monday works.")
  await f.press("reply")
  assert.ok(f.words().includes(f.sender.member_urn))
  f.sender.member_urn = "urn:li:fsd_profile:replacement"
  await f.press("confirm")
  assert.ok(f.words().includes("The sender or approval changed"))
  assert.equal(existsSync(f.path("queue")), false)
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
}))

test("a reply confirmation rechecks the recipient, latest message and uncertain delivery on later inbox pages", () => windowTest(async f => {
  const list = f.responses.smore_list_linkedin_conversations
  const row = (list({}) as { items: { last_message: object }[] }).items[0]
  const pending = [{ kind: "reply", body: "Elsewhere", state: "send_unknown", queued_at: "2026-01-08T10:00:00Z" }]
  f.route(false)
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  const body = "How about Monday?"
  f.control("reply:input").editor!.SetText(body)
  for (const change of [{ recipient_urn: "urn:li:fsd_profile:replacement" },
    { last_message: { ...row.last_message, urn: "newer" } }, { last_message: undefined }, { pending }]) {
    await f.press("reply")
    f.responses.smore_list_linkedin_conversations = ({ cursor }) => cursor === "next" ?
      { items: [{ ...row, ...change }] } : { items: [], next_cursor: "next" }
    await f.press("confirm")
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
    assert.equal(existsSync(f.path("queue")), false)
    if ("pending" in change) {
      assert.ok(f.words().includes("uncertain delivery"))
      assert.equal(f.tree().some(w => w.key === "reply:input"), false)
    } else {
      assert.ok(f.words().includes("conversation changed"))
      assert.ok(!f.tree().some(w => w.key === "reply" && !w.disabled))
    }
    f.responses.smore_list_linkedin_conversations = list
    await f.press("refresh")
    assert.equal(f.control("reply:input").editor!.Text(), body)
  }
  await f.press("reply")
  await f.press("confirm")
  assert.equal(f.sent("smore_submit_linkedin_message").length, 1)
}))

for (const during of ["composition", "confirmation", "thread failure", "list failure"]) for (const edited of [true, false]) {
  test(`a ${edited ? "changed body" : "new message"} during ${during} opens with an empty composer`, () => windowTest(async f => {
    const tool = "smore_submit_linkedin_message"
    const list = "smore_list_linkedin_conversations"
    const read = "smore_get_linkedin_conversation"
    const row = (f.responses[list]({}) as { items: { last_message: object }[] }).items[0]
    await reviewSam(f)
    const last = { ...row.last_message, urn: edited ? "incoming" : "newer", body: "Only Tuesday is possible." }
    f.responses[list] = () => ({ items: [{ ...row, last_message: last }] })
    f.responses[read] = () => ({ items: [last], inbox_complete: true })
    await f.press(during === "confirmation" ? "confirm" : "cancel")
    if (during.endsWith("failure")) {
      const failed = during === "list failure" ? list : read
      f.refusals.set(failed, "rate_limited")
      await f.press("refresh")
      assert.equal(f.tree().some(w => w.key === "reply:input"), false)
      f.refusals.delete(failed)
    }
    await f.press("refresh")
    assert.match(f.words(), /Only Tuesday is possible/)
    assert.equal(f.control("reply:input").editor!.Text(), "")
    assert.equal(f.tree().find(w => w.key === "reply" && w.onPress)?.disabled, true)
    assert.equal(existsSync(f.path("queue")), false)
    assert.deepEqual(f.sent(tool), [])
  }))
}

test("refresh restores the original draft only for the same recipient name and message", () => windowTest(async f => {
  const list = "smore_list_linkedin_conversations"
  const row = (f.responses[list]({}) as { items: object[] }).items[0]
  await reviewSam(f)
  await f.press("cancel")
  f.refusals.set(list, "rate_limited")
  await f.press("refresh")
  assert.equal(f.tree().some(w => w.key === "reply:input"), false)
  f.refusals.delete(list)
  await f.press("refresh")
  assert.equal(f.control("reply:input").editor!.Text(), "Monday works.")
  f.responses[list] = () => ({ items: [{ ...row, person: { name: "Another person" } }] })
  await f.press("refresh")
  assert.equal(f.control("reply:input").editor!.Text(), "")
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
}))

test("refresh never carries an unsent reply over to another recipient", () => windowTest(async f => {
  const row = (f.responses.smore_list_linkedin_conversations({}) as { items: object[] }).items[0]
  const message = (f.responses.smore_get_linkedin_conversation({}) as { items: object[] }).items[0]
  f.route(false)
  await f.press("tab", "Inbox")
  const id = JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""])
  await f.press(id)
  f.control("reply:input").editor!.SetText("For Sam only")
  const recipient_urn = "urn:li:fsd_profile:new"
  f.responses.smore_list_linkedin_conversations = () => ({ items: [{ ...row, recipient_urn, person: { name: "New" } }] })
  f.responses.smore_get_linkedin_conversation = () => ({ items: [{ ...message, recipient_urn, sender_urn: recipient_urn }] })
  await f.press("refresh")
  assert.equal(f.tree().some(w => w.key === "reply:input"), false)
  await f.press(id)
  assert.equal(f.control("reply:input").editor!.Text(), "")
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
}))

test("Dashboard periods use sender midnight and compare the same time of day across daylight saving", () => {
  const now = Date.parse("2026-03-11T16:02:01.123Z")
  const ranges = periods(7, "America/Los_Angeles", now)
  assert.equal(new Date(ranges.current.from).toISOString(), "2026-03-05T08:00:00.000Z")
  assert.equal(new Date(ranges.prior.to).toISOString(), "2026-03-04T17:02:01.123Z")
  assert.equal(new Date(ranges.prior.from).toISOString(), "2026-02-26T08:00:00.000Z")
  assert.equal(periods(90, "Unknown/Zone", now).zone, "UTC")
  const period = { ...ranges.current, accepted: 0, invited: 0, replied: 0, daily: [] }
  const mark = { urn: "a", recipient_urn: "b", sender_urn: "s", latest_at: "", needs_reply: false, person: null,
    conversation_state: "meeting_booked" as const, conversation_state_at: new Date(period.from).toISOString() }
  assert.equal(meetings([mark, mark, { ...mark, urn: "other", conversation_state_at: new Date(now).toISOString() }], period), 1)
  assert.equal(meetings([{ ...mark, conversation_state_at: null }], period), undefined)
})

test("Dashboard reads activity, counts each campaign contact once and opens filtered Leads without writing", async () => {
  const f = await standaloneApproval()
  const campaign = { id: "design", name: "Product designers", status: "active" }
  const first = { contact_id: "a", name: "Robin Doe", title: "Director", company: "Oak", state: "replied",
    invited_at: "2026-02-01T00:00:00Z", first_replied_at: "2026-02-01T02:30:00Z",
    linkedin_url: "https://www.linkedin.com/in/robin", workspace_campaign: campaign }
  const second = { ...first, contact_id: "b", name: "Alex Chen", state: "accepted", linkedin_url: "", workspace_campaign: null,
    first_replied_at: null, accepted_at: "2026-02-02T00:00:00Z" }
  const stats = "smore_get_linkedin_outbound_stats"
  f.tools.push({ name: stats, inputSchema: { type: "object" } })
  f.responses[stats] = filters => ({ filters, invitations_sent: 123, accepted_connections: 30, people_who_replied: 14,
    replies_received: 48, invitation_outcomes: { replied: 18 }, daily: [] })
  f.responses.smore_list_workspace_campaigns = () => ({ items: [campaign] })
  f.responses.smore_list_linkedin_people = args => args.cursor ? { items: [first, second] } : { items: [first], next_cursor: "more" }
  await f.mount()
  try {
    assert.equal(f.sent(stats).length, 0)
    f.tree(864)
    await flush()
    assert.match(f.words(), /Invited\n123/)
    assert.match(f.words(), /Replied\n14/)
    assert.match(f.words(), /Product designers\n1 person\n1\nInvited\n0\nAccepted\n1\nReplied/)
    assert.equal(f.sent(stats).length, 2)
    assert.ok(f.sent(stats).every(q => q.mode === "activity" && q.sender_urn === f.sender.member_urn && q.time_zone === f.policy.time_zone))
    assert.deepEqual(f.sent("smore_list_linkedin_people"), [{ connection_id: "selected", limit: 100 }, { connection_id: "selected", limit: 100, cursor: "more" }])
    await f.press("period:7")
    assert.equal(f.sent(stats).length, 4)
    assert.equal(f.sent("smore_list_linkedin_people").length, 2)
    await f.press("campaignLeads:design")
    assert.match(f.words(), /Robin Doe/)
    assert.doesNotMatch(f.words(), /Alex Chen/)
    await f.press("person:contact:a")
    assert.match(f.words(), /First reply/)
    await f.press("personProfile:a")
    assert.deepEqual(f.links, ["https://www.linkedin.com/in/robin"])
    await f.press("person")
    await f.press("campaignLeads")
    assert.match(f.words(), /Alex Chen/)
    await f.press("tab-Accepted")
    assert.doesNotMatch(f.words(), /Robin Doe/)
    f.control("search").editor!.SetText("none")
    assert.match(f.words(), /No matching leads/)
    await f.press("tab", "Dashboard")
    assert.equal(f.sent(stats).length, 4)
    await f.press("period:30")
    assert.equal(f.sent(stats).length, 4)
    assert.match(f.words(), /Invited\n123/)
    f.responses[stats] = filters => ({ filters: { ...filters, sender_urn: "another" }, invitations_sent: 400,
      accepted_connections: 100, people_who_replied: 71 })
    await f.press("period:90")
    assert.match(f.words(), /Couldn’t load activity/)
    assert.doesNotMatch(f.words(), /400|123/)
    await f.press("needsReply")
    assert.match(f.words(), /Sam Lee/)
    assert.deepEqual(f.dispatched, [])
    assert.equal(f.sent("smore_submit_linkedin_message").length, 0)
    assert.equal(f.sent("smore_append_linkedin_campaign").length, 0)
  } finally { f.dispose() }
})

test("People refresh reuses identical contacts by ID and preserves the previous directory when activity or campaigns change", async () => {
  const campaign = { id: "one", name: "Design" }
  const invited = "2026-01-01T03:00:00Z"
  const person: Person = { id: "a", name: "Sam", title: "Designer", company: "Design studio",
    state: "invited", invited, accepted: "", replied: "", campaign, url: "https://www.linkedin.com/in/sam" }
  const original = [{ ...person, id: "b" }, person, { ...person, id: "removed" }]
  const before = JSON.stringify(original)
  const update = sharedPersonFields(original)
  for (const change of [{ name: "Robin" }, { title: "Partner" }, { company: "Another studio" }, { url: "" },
    { state: "accepted" }, { invited: "" }, { accepted: invited }, { replied: invited },
    { campaign: { ...campaign, id: "two" } }, { campaign: { ...campaign, name: "New name" } }, { campaign: undefined }]) {
    const next = update({ ...person, ...change })
    assert.notEqual(next, person)
    assert.deepEqual(next, { ...person, ...change })
  }
  const f = desktop("/local", false)
  const row = { name: person.name, title: person.title, company: person.company, linkedin_url: person.url, state: person.state,
    invited_at: person.invited, workspace_campaign: { ...campaign }, connection_id: f.sender.connection_id, sender_urn: f.sender.member_urn }
  const api = { tools: async () => [], call: async <T>(_name: string, args: Record<string, unknown>) =>
    (args.cursor ? { items: [{ ...row, contact_id: "b" }, { ...row, contact_id: "c", title: "Founder" }] } :
      { items: [{ ...row, contact_id: "a" }, { ...row, contact_id: "c" }], next_cursor: "next" }) as T }
  const rows = await senderPeople(api, f.sender, () => {}, sharedPersonFields(original))
  assert.deepEqual(rows.map(row => row.id), ["a", "c", "b"])
  assert.equal(rows[0], original[1])
  assert.equal(rows[2], original[0])
  assert.equal(rows[1].title, "Founder")
  let reads = 0
  await assert.rejects(senderPeople(api, f.sender, () => { if (++reads === 3) throw new Error("Sender changed") },
    sharedPersonFields(original)), /Sender changed/)
  await assert.rejects(senderPeople(api, { ...f.sender, member_urn: "another" }, () => {}, sharedPersonFields(original)), /LinkedIn contact/)
  assert.equal(JSON.stringify(original), before)
})

test("Campaigns with identical names keep separate totals and account-only invitations", () => {
  const one = { id: "1", name: "Design" }
  const two = { ...one, id: "2" }
  const item = { id: "one", name: "Sam", title: "", company: "", url: "", state: "replied", invited: "sent", accepted: "", replied: "yes" }
  const rows = campaignRows({ loading: false, campaigns: [one, two], people: [{ ...item, campaign: two }, { ...item, id: "two" }] })
  assert.deepEqual(rows.map(c => [c.id, c.invited, c.accepted, c.replied]), [["", 1, 0, 1], ["1", 0, 0, 0], ["2", 1, 0, 1]])
  assert.deepEqual(campaignRows({ loading: true, campaigns: [two, one] }).map(c => c.id), ["1", "2"])
})

test("Campaigns with drafts ready to review come before larger campaigns without any", () => {
  const big = { id: "big", name: "Larger campaign" }
  const smaller = { id: "small", name: "Campaign with drafts" }
  const empty = { id: "empty", name: "Another campaign" }
  const people = [big, smaller].flatMap(campaign => Array.from({ length: campaign === big ? 10 : 2 }, (_, i) => ({
    id: campaign.id + i, name: "Sam", title: "", company: "", url: "https://www.linkedin.com/in/sam" + campaign.id + i,
    state: "invited", invited: "sent", accepted: "", replied: "", campaign,
  })))
  const base = { state: "new", profile_url: "https://www.linkedin.com/in/sam", connection_id: "test", detail: "", row_id: "new" } as Queue["cards"][number]
  const cards: Queue["cards"] = [{ ...base, profile_url: base.profile_url + "small", campaign: smaller },
    { ...base, profile_url: base.profile_url + "big", row_id: "unqualified", campaign: big, crm: "Unqualified" }]
  const rows = campaignRows({ loading: false, campaigns: [big, empty, smaller], people }, cards)
  assert.deepEqual(rows.map(c => [c.id, c.outbox, c.invited]), [[smaller.id, 1, 2], [empty.id, 0, 0], [big.id, 0, 10]])
  assert.deepEqual(campaignRows({ loading: true, campaigns: [empty, big, smaller] }, cards).map(c => c.id), rows.map(c => c.id))
})

test("Enrolled cards do not count as sent invitations or duplicate LinkedIn People", () => {
  const campaign = { id: "1", name: "Design" }
  const url = "https://www.linkedin.com/in/sam"
  const person = { id: "one", name: "Sam", title: "", company: "", url, state: "invited", invited: "sent", accepted: "", replied: "", campaign }
  const local = { campaign, profile_url: url, state: "enrolled" } as Queue["cards"][number]
  const [row] = campaignRows({ loading: false, people: [person] }, [local, { ...local, profile_url: url + "2" }])
  assert.deepEqual([row.people, row.invited, row.outbox], [2, 1, 0])
})

test("Debug selects a live approval without confirming and attaches only a draft at its source", () => windowTest(async f => {
  f.route(false)
  await flush()
  const comments: ComposerQuoteSpec[] = []
  Object.assign(f.ctx.GetService("Workspace"), { ReadFileAsync: async (file: string) => ({ text: read(join(checkout, file)) }) })
  Object.assign(f.ctx.GetService("Composer"), { AttachQuote: (comment: ComposerQuoteSpec) => comments.push(comment) })
  assert.equal((await stageSam(f)).value.staged, 1)
  await f.press("tab", "Outreach")
  await f.press("batch")
  const staleConfirm = f.control("confirm").onPress!
  await f.press("debug")
  await f.press("comment")
  staleConfirm()
  await f.press("confirm")
  assert.match(f.words(), /Confirm approval · gui\/core\/linkedInView.ts:/)
  const editor = f.control("comment-text").editor!
  assert.equal(f.tree().find(w => w.key === "add-comment")?.disabled, true)
  editor.SetText("Make the sender clearer")
  const staleAdd = f.control("add-comment").onPress!
  await f.press("add-comment")
  staleAdd()
  staleConfirm()
  assert.equal(comments.length, 1)
  const line = read(join(checkout, "gui/core/linkedInView.ts")).split("\n").findIndex(s => s.includes("function confirmation(")) + 1
  const source = "Plugin · smore-linkedin · main · gui/init.ts · Review"
  assert.deepEqual(comments[0], { label: "Confirm approval", source, focus: true,
    text: `Make the sender clearer\n${source}\nConfirm approval · gui/core/linkedInView.ts:${line}` })
  assert.equal(editor.Text(), "")
  assert.ok(f.control("confirm"))
  await f.press("cancel")
  assert.equal(f.dispatched.length, 0)
  assert.equal(f.queue().cards[0].state, "new")
}))

test("Debug keeps LinkedIn content out of quotes and ignores obsolete targets after a route change", () => windowTest(async f => {
  f.route(false)
  await flush()
  const quotes: ComposerQuoteSpec[] = []
  Object.assign(f.ctx.GetService("Composer"), { AttachQuote: (item: ComposerQuoteSpec) => quotes.push(item) })
  await f.press("tab", "Inbox")
  const thread = f.tree().find(w => w.label === "Open conversation with Sam Lee")!.key!
  const calls = f.calls.length
  await f.press("debug")
  await f.press("comment")
  await f.press(thread)
  assert.match(f.words(), /Conversation row/)
  f.control("comment-text").editor!.SetText("Move the timestamp")
  await f.press("add-comment")
  assert.equal(quotes.length, 1)
  assert.match(quotes[0].text, /Move the timestamp\nPlugin · smore-linkedin · main · gui\/init.ts · Inbox\nConversation row · gui\/core\/linkedInView.ts · conversation/)
  for (const secret of [thread, f.workspaceId, f.sender.member_urn, f.lead.name, f.lead.profile_url, "Are you free", f.access]) {
    assert.ok(!JSON.stringify(quotes).includes(secret))
  }
  assert.equal(f.calls.length, calls)
  await f.press("comment")
  await f.press("tab", "Settings")
  assert.match(f.words(), /Navigation tab/)
  await f.press("cancel-comment")
  await f.press(thread)
  f.control("reply:input").editor!.SetText("Private reply")
  await f.press("comment")
  assert.equal(f.control("reply:input").editor, undefined)
  let resolve!: (result: ReadResult) => void
  Object.assign(f.ctx.GetService("Workspace"), { ReadFileAsync: () => new Promise<ReadResult>(r => { resolve = r }) })
  await f.press("reply")
  f.control("comment-text").editor!.SetText("Move this button")
  const add = f.control("add-comment").onPress!
  add()
  f.route(true)
  resolve({})
  await flush()
  f.route(false)
  add()
  assert.equal(quotes.length, 1)
  assert.equal(f.control("reply:input").editor!.Text(), "Private reply")
  assert.equal(f.dispatched.length, 0)
  assert.equal(f.links.length, 0)
}))

test("Debug protects signed-out controls and keeps the comment when the composer is unavailable", () => windowTest(async f => {
  f.route(false)
  await f.press("tab", "Settings")
  await f.press("signOut")
  const notes: ComposerNoteAttachmentSpec[] = []
  const links = [...f.links]
  const composer = f.ctx.GetService("Composer")
  Object.assign(composer, { Active: () => false, Quotable: () => false, AttachNote: (note: ComposerNoteAttachmentSpec) => {
    notes.push(note)
    return "draft"
  } })
  await f.press("debug")
  await f.press("comment")
  await f.press("signIn")
  f.control("comment-text").editor!.SetText("Use a shorter label")
  await f.press("add-comment")
  assert.match(f.words(), /Open the original chat/)
  Object.assign(composer, { Active: () => true })
  await f.press("add-comment")
  assert.equal(notes.length, 1)
  assert.match(notes[0].text, /Use a shorter label/)
  assert.match(notes[0].text, /gui\/core\/fieldGuide.ts · nativeButton$/)
  assert.deepEqual(f.links, links)
  assert.equal(f.opened(), 0)
  assert.ok(f.control("signIn"))
}))

test("Builder comments pin a spot, replace it with an area or quote the whole live panel", () => windowTest(async f => {
  f.route(false)
  await flush()
  const quotes: ComposerQuoteSpec[] = []
  Object.assign(f.ctx.GetService("Composer"), { AttachQuote: (item: ComposerQuoteSpec) => quotes.push(item) })
  await f.press("debug")
  await f.press("comment")
  const canvas = f.tree().find(w => w.key === "comment-surface") as unknown as UiCanvasProps
  const event = (x: number, y: number): UiEvent => ({ kind: "pointer-down", x, y, width: 470, height: 590, inside: true, button: "left" })
  canvas.onPointerDown!(event(12, 20))
  canvas.onPointerUp!(event(13, 22))
  assert.match(f.words(), /\(13, 22\) on 470 × 590 pt/)
  const editor = f.control("comment-text").editor!
  editor.SetText("Change this area")
  canvas.onPointerDown!(event(200, 170))
  canvas.onPointerUp!(event(20, 40))
  assert.ok(f.tree().some(w => w.key === "comment-pin"))
  await f.press("add-comment")
  assert.match(quotes[0].text, /Change this area\nPlugin · smore-linkedin .*Dashboard\n.*\(20, 40\) to \(200, 170\) on 470 × 590 pt/)
  await f.press("comment")
  f.control("comment-text").editor!.SetText("Change the whole view")
  await f.press("add-comment")
  assert.equal(quotes.length, 2)
  assert.match(quotes[1].text, /Change the whole view\nPlugin · smore-linkedin .*Dashboard\ngui\/core\/linkedInView.ts · dashboard$/)
  await f.press("debug")
  assert.ok(!f.tree().some(w => w.key === "comment"))
  assert.deepEqual(f.dispatched, [])
}))

test("An inbound reply alone cannot qualify a lead", () => {
  const person = { id: "1", name: "Sam", title: "", company: "", url: "", state: "replied", invited: "sent", accepted: "", replied: "received" }
  assert.equal(personStatus(person), "Working")
  assert.equal(personStatus({ ...person, state: "stopped" }), "Unqualified")
  assert.equal(personStatus(person, "Qualified"), "Qualified")
})

test("Contact status persists after reload without inventing a LinkedIn reply", () => windowTest(async f => {
  f.responses.smore_list_linkedin_people = () => ({ items: [{ contact_id: "sam", name: "Sam Jones", state: "accepted",
    linkedin_url: "https://www.linkedin.com/in/sam", accepted_at: "2026-01-01T00:00:00Z" }] })
  await f.press("tab", "Leads")
  await f.press("overview")
  await f.press("person:contact:sam")
  await f.press("crm:contact:sam:Qualified")
  assert.deepEqual(f.queue().statuses, [{ contact: "sam", member: f.sender.member_urn, connection: f.sender.connection_id, status: "Qualified" }])
  f.peer().disconnect()
  assert.ok((await f.turn()).ok)
  await f.press("tab", "Leads")
  await f.press("tab-Qualified")
  assert.match(f.words(), /Sam Jones/)
  await f.press("tab-Replied")
  assert.doesNotMatch(f.words(), /Sam Jones/)
  assert.deepEqual(f.dispatched, [])
}))

for (const count of [0, 1, 2]) test(`A local campaign with ${count} workspace matches binds only the approved destination`, () => windowTest(async f => {
  assert.equal((await stageSam(f)).value.staged, 1)
  const id = f.queue().cards[0].row_id
  await f.press("tab", "Outreach")
  await f.press(`showLead:${id}`)
  Object.assign(f.ctx.GetService("Dialog"), { PromptAsync: async () => "Design" })
  await f.press(`localCampaign:${id}`)
  assert.equal(f.queue().cards[0].pendingCampaign, "Design")
  f.responses.smore_list_workspace_campaigns = () => ({ items: Array.from({ length: count }, (_, i) =>
    ({ id: `campaign-${i}`, name: "Design", status: "active" })) })
  await f.press(`enroll:${id}`)
  assert.equal(f.dispatched.length, 0)
  if (count > 1) {
    assert.match(f.words(), /Several campaigns have this name/)
    assert.ok(!f.tree().some(w => w.key === "confirm"))
    return
  }
  assert.match(f.words(), count ? /Workspace campaign: Design · campaign-0/ : /Local campaign: Design\nAccount campaign only/)
  await f.press("cancel")
  assert.equal(f.queue().cards[0].pendingCampaign, "Design")
  await f.press(`enroll:${id}`)
  await f.press("confirm")
  const persisted = f.dispatched[0]
  assert.ok(persisted, f.words())
  assert.ok(validFile(persisted, "queue", citedSignal))
  assert.equal(persisted.cards[0].pendingCampaign, undefined)
  assert.equal(persisted.cards[0].campaign?.id, count ? "campaign-0" : undefined)
  assert.equal(persisted.enrollments[0].request.workspace_campaign_id, count ? "campaign-0" : undefined)
  assert.equal(f.sent("smore_append_linkedin_campaign").length, 1)
}))

test("Dashboard opens first and Inbox searches locally and shows the list beside the thread only when wide", () => windowTest(async f => {
  assert.equal(f.control("tab-Dashboard").selected, true)
  assert.deepEqual(f.tree().find(w => w.key === "navigation")!.children!.filter(w => w.label).map(w => w.label),
    ["Dashboard", "Leads", "Lists", "Outbox (0)", "Inbox (1)", "Settings"])
  await f.press("tab", "Inbox")
  assert.equal(f.control("tab-Inbox").selected, true)
  assert.equal(f.control("tab-Needs reply").selected, true)
  const counts = () => f.tree().find(w => w.key === "inboxFilter")!.children!.map(w => w.label)
  assert.deepEqual(counts(), ["Needs reply (1)", "Waiting on them (0)", "Meeting booked (0)", "All (1)"])
  const query = f.control("search").editor!
  const reads = f.calls.length
  query.SetText("no match")
  assert.match(f.words(), /No matching conversations/)
  assert.deepEqual(counts(), ["Needs reply (0)", "Waiting on them (0)", "Meeting booked (0)", "All (0)"])
  query.SetText("sam")
  assert.match(f.words(), /Sam Lee/)
  assert.equal(f.calls.length, reads)
  assert.ok(!f.tree(390).some(w => w.key === "reply:input"))
  f.tree(864)
  await flush()
  const wide = f.tree(864, 780, true)
  assert.ok(wide.some(w => w.key === "search"))
  assert.ok(!wide.some(w => w.key === "back"))
  const reply = wide.find(w => w.key === "reply:input")!.editor!
  reply.SetText("A private draft")
  const narrow = f.tree(390, 550)
  assert.ok(narrow.some(w => w.key === "back"))
  assert.ok(narrow.findIndex(w => w.key === "thread-scroll") > narrow.findIndex(w => w.key === "back"))
  assert.ok(narrow.findIndex(w => w.key === "reply:input") > narrow.findIndex(w => w.key === "thread-scroll"))
  assert.ok(!narrow.some(w => w.key === "search"))
  assert.equal(f.control("reply:input").editor!.Text(), "A private draft")
  assert.equal(f.sent("smore_get_linkedin_conversation").length, 1)
  await f.press("back")
  assert.equal(f.control("search").editor!.Text(), "sam")
  assert.deepEqual(f.dispatched, [])
}))

test("inbox opens blank, binds the reply and preserves an interrupted submission across reload and sign-out", () => windowTest(async f => {
  f.route(true)
  await f.press("tab", "Inbox")
  assert.deepEqual(f.tree().find(w => w.key === "inboxFilter")!.children!.map(w => w.key),
    ["tab-Needs reply", "tab-Waiting on them", "tab-Meeting booked", "tab-All"])
  const row = JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""])
  await f.press(row)
  assert.ok(f.words().includes("Original invitation"))
  assert.ok(f.words().includes("Are you free on Monday?"))
  const editor = f.control("reply:input").editor!
  assert.equal(editor.Text(), "")
  await f.press("mark:done")
  assert.equal(f.badges.at(-1), 0)
  await f.press("mark:waiting_on_us")
  assert.equal(f.badges.at(-1), 1)
  const body = "How about Monday? https://example.org/details"
  editor.SetText(body)
  assert.ok(f.words().includes("Review reply"))
  await f.press("reply")
  assert.ok(f.words().includes(body))
  assert.equal(f.dispatched.length, 0)
  await f.press("confirm")
  const lock = f.dispatched[0].replies[0]
  assert.equal(lock.receipt.state, "checking")
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [{ ...lock.args, expected_inbound_urn: "incoming", body, idempotency_key: lock.key }])
  await f.press("reload")
  await f.press("tab", "Inbox")
  await f.press(row)
  assert.ok(f.words().includes("Checking delivery"))
  assert.ok(!f.words().includes("Review reply"))
  await f.press("check")
  assert.equal(f.sent("smore_submit_linkedin_message").length, 1)
  await f.press("tab", "Settings")
  await f.press("signOut")
  assert.equal(f.withdrawn(), true)
  assert.equal(f.removed(), true)
  assert.equal(f.peer().request("expired"), false)
  assert.ok(f.words().includes("Sign in to S’more"))
  assert.ok(!f.words().includes(body))
}))

test("another client’s uncertain send holds the composer until refresh; recovery checks the approved run across reloads", () => windowTest(async f => {
  const list = f.responses.smore_list_linkedin_conversations
  const row = (list({}) as { items: object[] }).items[0]
  const pending = [{ kind: "reply", body: "Sent elsewhere", state: "send_unknown", queued_at: "2026-01-03T10:00:00Z" }]
  const conversation_urn = "urn:li:conversation:sam"
  f.responses.smore_list_linkedin_conversations = () => ({ items: [{ ...row, pending }] })
  f.route(false)
  await f.press("tab", "Inbox")
  await f.press("refresh")
  await f.press(JSON.stringify([f.sender.member_urn, conversation_urn, ""]))
  assert.ok(f.words().includes("uncertain delivery"))
  assert.equal(f.tree().some(w => w.key === "reply:input"), false)
  f.responses.smore_list_linkedin_conversations = list
  await f.press("refresh")
  f.control("reply:input").editor!.SetText("Monday works.")
  const ack = { reply_id: "reply", run_id: "approved-run" }
  f.responses.smore_submit_linkedin_message = () => ack
  const status = { ...ack, conversation_urn, expected_inbound_urn: "incoming", delivery: "sent" }
  f.responses.smore_get_linkedin_reply = () => ({ ...status, run_id: "another" })
  await f.press("reply")
  await f.press("confirm")
  assert.deepEqual(f.queue().replies[0].receipt, { state: "checking", receiptId: ack.reply_id, runId: ack.run_id, detail: "Delivery is uncertain. Check the conversation in S’more before sending anything else." })
  await f.press("reload")
  assert.equal(f.queue().replies[0].receipt.state, "checking")
  f.responses.smore_get_linkedin_reply = () => status
  await f.press("tab", "Outreach")
  await f.press("tick")
  assert.deepEqual(f.queue().replies[0].receipt, { state: "sent", receiptId: ack.reply_id, runId: ack.run_id })
  assert.equal(f.sent("smore_get_linkedin_reply").length, 3)
  assert.equal(f.sent("smore_submit_linkedin_message").length, 1)
}))

type Desktop = ReturnType<typeof desktop>

async function reloadOutreach(f: Desktop) {
  await f.press("reload")
  await f.press("tab", "Outreach")
  await f.press("tick")
}

async function reviewSam(f: Desktop) {
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  f.control("reply:input").editor!.SetText("Monday works.")
  await f.press("reply")
}

async function stageSam(f: Desktop) {
  const { signal_type, observed_at } = (await f.turn("smore_lookup_linkedin_post_comments")).value
  const lead = { ...f.lead, signal_type, observed_at }
  return f.turn("ollie_stage_leads", { connection_id: f.sender.connection_id, leads: [lead] })
}

test("a disconnected Camp peer cannot reopen an uncertain reply in writable foreground storage", () => windowTest(async f => {
  const local = new Map<string, string>()
  Object.assign(f.ctx.GetService("Workspace"), {
    StatAsync: async (path: string) => ({ exists: local.has(path) }),
    ReadFileAsync: async (path: string) => ({ text: local.get(path) }),
    WriteFileAsync: async (path: string, value: string) => { local.set(path, value); return { ok: true } },
  })
  const tool = "smore_submit_linkedin_message"
  f.route(false)
  await reviewSam(f)
  await f.press("confirm")
  const saved = f.queue().replies[0]
  assert.equal(saved.receipt.state, "checking")
  f.peer().disconnect()
  await flush()
  for (const other of [false, true, false]) {
    f.route(other)
    await flush()
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, saved.args.conversation_urn, ""]))
    const editor = f.tree().find(w => w.key === "reply:input")?.editor
    if (editor) {
      editor.SetText(saved.args.body)
      await f.press("reply")
      await f.press("confirm")
    }
    assert.equal(f.sent(tool).length, 1)
    assert.equal(editor, undefined)
    assert.match(f.words(), /Reconnect your Camp teammate|Checking delivery/)
  }
  assert.equal(local.size, 0)
  assert.equal((await f.turn()).ok, true)
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, saved.args.conversation_urn, ""]))
  assert.ok(f.words().includes("Checking delivery"))
  assert.deepEqual(f.queue().replies, [saved])
  assert.equal(f.sent(tool).length, 1)
}))

test("disconnect cancels an open approval even if the same Camp session immediately rebinds", () => windowTest(async f => {
  f.route(false)
  await reviewSam(f)
  const old = f.control("confirm")
  f.peer().disconnect()
  old.onPress!()
  assert.equal((await f.turn()).ok, true)
  old.onPress!()
  await flush()
  assert.equal(existsSync(f.path("queue")), false)
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
}))

const oldSession = (f: Desktop, profile = f.profile) => JSON.stringify([...JSON.parse(f.session), profile])

async function reopenPeer(f: Desktop) {
  f.peer().disconnect()
  assert.ok((await f.turn()).ok)
}

async function replaceConnection(f: Desktop, id: string, reopen: boolean) {
  await observeSender(f, "disconnected")
  f.sender.connection_id = id
  f.policy.connection_id = id
  const campaign = f.responses.smore_list_linkedin_account_campaigns({}) as { items: object[] }
  f.responses.smore_list_linkedin_account_campaigns = () => ({ items: [{ ...campaign.items[0], connection_id: id, sender_urn: f.sender.member_urn }] })
  f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender] })
  if (reopen) await reopenPeer(f)
  else {
    await f.press("tab", "Outreach")
    await f.press("tick")
  }
  await f.press("tab", "Settings")
  await f.press("sender", id)
  assert.ok(f.words().includes(f.sender.member_urn))
}

for (const reopen of [true, false]) for (const id of ["selected", "new-connection"]) {
  for (const format of ["current", "older", "profile"]) {
    test(`reply lock through connection replacement: ${id}, ${format}, reopen=${reopen}`, () => windowTest(async f => {
      const tool = await reviewAction(f, "reply")
      await f.press("confirm")
      const saved = f.queue()
      const prior = saved.replies[0]
      assert.equal(prior.receipt.state, "checking")
      if (format !== "current") {
        Reflect.deleteProperty(prior, "sender_urn")
        const session = format === "profile" ? oldSession(f) : f.session
        writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [session]: saved } }))
        await f.press("reload")
      }
      await replaceConnection(f, id, reopen)
      for (let i = 0; i < 2; i++) {
        if (i) await reopenPeer(f)
        await f.press("tab", "Inbox")
        await f.press(JSON.stringify([f.sender.member_urn, prior.args.conversation_urn, ""]))
        await f.press("refresh")
        if (f.tree().some(w => w.key === "reply:input")) {
          f.control("reply:input").editor!.SetText(prior.args.body)
          await f.press("reply")
          await f.press("confirm")
        }
        assert.equal(f.sent(tool).length, 1)
        assert.match(f.words(), /Checking delivery/)
        assert.equal(f.tree().some(w => w.key === "reply:input"), false)
        assert.equal(f.words().includes(prior.args.body), format === "current" || id === prior.args.connection_id)
        await f.press("check")
        const file = JSON.parse(read(f.path("queue"))).sessions
        assert.deepEqual(file[format === "profile" ? oldSession(f) : f.session].replies, [prior])
      }
    }, false, f => [format === "profile" ? oldSession(f) : f.session]))
  }

  for (const revision of [8, 9]) {
    test(`activation lock through connection replacement: ${id}, ${revision}, reopen=${reopen}`, () => windowTest(async f => {
      const tool = await reviewAction(f, "sequence")
      f.responses[tool] = () => { throw new Error("Missing acknowledgement") }
      f.responses.smore_get_linkedin_account_automation = () => { throw new Error("Offline") }
      await f.press("confirm")
      const [prior] = f.queue().activations
      assert.equal(prior.state, "checking")
      await replaceConnection(f, id, reopen)
      f.defaults.revision = revision
      for (let i = 0; i < 2; i++) {
        if (i) await reopenPeer(f)
        await f.press("tab", "Outreach")
        await f.press("tick")
        assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
        const result = await f.turn("ollie_stage_sequence", { connection_id: id, defaults_revision: revision })
        if (result.ok) {
          await f.press(`sequence:${revision}`)
          await f.press("confirm")
        }
        assert.equal(f.sent(tool).length, 1)
        assert.equal(result.error, "revision_conflict")
        assert.match(f.words(), /Checking activation/)
        await f.press("check")
        assert.deepEqual(f.queue().activations.map(a => [a.key, a.request, a.state]), [[prior.key, prior.request, "checking"]])
      }
    }))
  }
}

for (const legacy of [false, true]) for (const status of ["active", "paused", "off", "other member", "other account", "stale", "unavailable"]) {
  test(`activation evidence after connection replacement: ${status}, legacy=${legacy}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    f.responses[tool] = () => { throw new Error("Missing acknowledgement") }
    f.responses[lookup] = () => { throw new Error("Offline") }
    await f.press("confirm")
    const saved = f.queue()
    const prior = saved.activations[0]
    assert.equal(prior.state, "checking")
    const profile = legacy ? oldSession(f) : f.session
    const other = JSON.parse(JSON.stringify(saved))
    other.activations[0].key = "different-profile"
    const sessions = { [profile]: saved, [oldSession(f, "different")]: other, [f.session]: legacy ? blank() : saved }
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions }))
    await replaceConnection(f, "replacement", true)
    await f.press("tab", "Outreach")
    const stage = () => f.turn("ollie_stage_sequence", { connection_id: "replacement", defaults_revision: 8 })
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.equal((await stage()).error, "revision_conflict")
    assert.match(f.words(), /Checking activation/)
    if (status !== "unavailable") f.responses[lookup] = () => ({
      account_id: status === "other account" ? prior.sender : f.sender.connection_id,
      sender_urn: status === "other member" ? "another" : f.sender.member_urn,
      status: ["paused", "off"].includes(status) ? status : "active", revision: status === "off" ? 0 : 1,
      defaults_revision: status === "off" ? null : status === "stale" ? 7 : prior.revision,
      inherits: true, exceptions: null, defaults_current_revision: 8,
    })
    const expected = status === "active" ? "applied" : status === "paused" ? "blocked" : "checking"
    await f.press("check")
    assert.deepEqual(f.sent(lookup).at(-1), { connection_id: "replacement" })
    await reopenPeer(f)
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.equal((await stage()).error, "revision_conflict")
    const file = JSON.parse(read(f.path("queue"))).sessions
    assert.deepEqual(file[oldSession(f, "different")], other)
    assert.equal(file[profile].activations.length, 1)
    const [result] = file[profile].activations
    assert.deepEqual([result.state, result.key, result.request, result.review], [expected, prior.key, prior.request, prior.review])
    assert.equal(result.restage, undefined)
    if (legacy) assert.deepEqual(file[f.session], blank())
    assert.equal(f.sent(tool).length, 1)
  }, false, f => [...new Set([legacy ? oldSession(f) : f.session, oldSession(f, "different"), f.session])]))
}

for (const delivery of ["sent", "failed", "send_unknown", "mismatched"]) for (const legacy of [false, true]) {
  test(`receipt after connection replacement: ${delivery}, legacy=${legacy}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "reply")
    const read = "smore_get_linkedin_reply"
    const ack = { reply_id: "one", run_id: "approved" }
    const evidence = { ...ack, conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming" }
    f.responses[tool] = () => ack
    f.responses[read] = () => ({ ...evidence, delivery: "queued" })
    await f.press("confirm")
    const saved = f.queue()
    const prior = saved.replies[0]
    assert.equal(prior.receipt.state, "queued")
    if (legacy) {
      Reflect.deleteProperty(prior, "sender_urn")
      writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: saved } }))
    }
    await replaceConnection(f, "reconnected", true)
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, evidence.conversation_urn, ""]))
    f.responses[read] = () => delivery === "mismatched" ? { ...evidence, delivery: "sent", run_id: "different" } : { ...evidence, delivery }
    assert.match(f.words(), /Queued/)
    await f.press("check")
    const next = f.queue().replies[0]
    assert.equal(next.receipt.state, delivery === "failed" ? "blocked" : delivery === "sent" ? "sent" : "checking")
    assert.equal(next.key, prior.key)
    assert.deepEqual(next.args, prior.args)
    assert.equal(next.receipt.runId, ack.run_id)
    if (f.tree().some(w => w.key === "reply:input")) {
      f.control("reply:input").editor!.SetText("Another attempt")
      await f.press("reply")
      if (f.tree().some(w => w.key === "confirm")) await f.press("confirm")
    }
    assert.equal(f.sent(tool).length, delivery === "failed" ? 2 : 1)
  }))
}

test("reconnecting checks the same profile’s older approvals without exposing another profile or copying private replies", () => windowTest(async f => {
  const tool = "smore_submit_linkedin_message"
  f.route(false)
  await reviewSam(f)
  await f.press("confirm")
  const [unanswered] = f.queue().replies
  const queued = { key: "stored", args: { ...unanswered.args, conversation_urn: "older-thread" },
    receipt: { state: "queued", receiptId: "older-reply", runId: "older-run" } }
  const foreign = { ...blank(), replies: [{ ...queued, key: "foreign", args: { ...unanswered.args, body: "Another profile" },
    receipt: { ...queued.receipt, receiptId: "foreign-reply" } }] }
  const sessions = { [f.session]: blank(), [oldSession(f)]: { ...blank(), replies: [unanswered, queued] },
    [oldSession(f, "foreign")]: foreign }
  writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions }))
  f.responses.smore_get_linkedin_reply = ({ reply_id }) => ({ reply_id, run_id: "older-run", conversation_urn: "older-thread",
    expected_inbound_urn: unanswered.args.expected_inbound_urn, delivery: "sent" })
  for (let i = 0; i < 2; i++) {
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, unanswered.args.conversation_urn, ""]))
    assert.doesNotMatch(f.words(), /Another profile/)
    if (f.tree().some(w => w.key === "reply:input")) {
      f.control("reply:input").editor!.SetText(unanswered.args.body)
      await f.press("reply")
      await f.press("confirm")
    }
    assert.equal(f.sent(tool).length, 1)
    assert.equal(f.tree().some(w => w.key === "reply:input"), false)
    assert.match(f.words(), /Checking delivery/)
    assert.ok(f.words().includes(unanswered.args.body))
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [{ reply_id: "older-reply" }])
    assert.equal((await stageSam(f)).value.staged, i === 0 ? 1 : 0)
    const saved = JSON.parse(read(f.path("queue"))).sessions
    assert.deepEqual(saved[f.session].replies, [])
    assert.deepEqual(saved[oldSession(f, "foreign")], foreign)
    assert.deepEqual(saved[oldSession(f)].replies[0], unanswered)
    assert.equal(saved[oldSession(f)].replies[1].receipt.state, "sent")
  }
}, false, f => [f.session, oldSession(f), oldSession(f, "foreign")]))

test("the legacy queue can be the only saved copy of an unresolved reply", () => windowTest(async f => {
  const args = { connection_id: f.sender.connection_id, conversation_urn: "urn:li:conversation:sam",
    expected_inbound_urn: "incoming", body: "Pending from the same profile" }
  const legacy = { ...blank(), replies: [{ key: "older-key", args, receipt: { state: "checking" } }] }
  const original = JSON.stringify({ version: 1, sessions: { [oldSession(f)]: legacy } })
  writeFileSync(f.path("queue"), original)
  f.peer().disconnect()
  assert.ok((await f.turn()).ok)
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, args.conversation_urn, ""]))
  assert.match(f.words(), /Checking delivery/)
  assert.equal(f.tree().some(w => w.key === "reply:input"), false)
  assert.equal(read(f.path("queue")), original)
}, false, f => [oldSession(f)]))

for (const action of ["reply", "enrollment"]) {
  test(`loss of the learning count during ${action} persistence permits a new review only before dispatch`, () => windowTest(async f => {
    const tool = action === "reply" ? "smore_submit_linkedin_message" : "smore_append_linkedin_campaign"
    const receipt = { draft_id: "pending" }
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tab", "Outreach")
    await f.press("tick")
    await f.press("tab", "Settings")
    await f.press("learning")
    f.responses.smore_draft_linkedin_message = () => ({ ...receipt, type: "invite", platform: "linkedin", state: "queued", poll_after_s: 125 })
    const input = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-pending" }
    assert.equal((await f.turn("smore_draft_linkedin_message", input)).value.state, "queued")
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      assert.equal((await stageSam(f)).value.staged, 1)
      await f.press("batch")
    }
    let resume!: () => void
    const paused = new Promise<void>(resolve => { resume = resolve })
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const result = await run(spec)
      if (JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") await paused
      return result
    } })
    await f.press("confirm")
    const prior = action === "reply" ? f.queue().replies[0] : f.queue().enrollments[0]
    assert.match(JSON.stringify(prior), /voice_confirmation/)
    const { confirmed_linkedin_sends_count: _, ...sender } = f.sender
    f.responses.smore_list_linkedin_connections = () => ({ connections: [sender] })
    const now = Date.now
    Date.now = () => now() + 126000
    try { assert.equal((await f.turn("ollie_check_draft", receipt)).error, "account_forbidden") }
    finally { Date.now = now; resume() }
    await flush()
    assert.deepEqual(f.sent(tool), [])
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    assert.doesNotMatch(JSON.stringify(f.queue()), /voice_confirmation|signal_context/)
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Outreach")
    await f.press("tick")
    if (action === "reply") await reviewSam(f)
    else await f.press("batch")
    assert.match(f.words(), /Learning is off/)
    assert.deepEqual(f.sent(tool), [])
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 1)
    assert.notEqual(f.sent(tool)[0].idempotency_key, prior.key)
    assert.doesNotMatch(JSON.stringify(f.sent(tool)), /voice_confirmation|signal_context/)
    await reloadOutreach(f)
    assert.equal(f.sent(tool).length, 1)
    assert.equal(action === "reply" ? f.queue().replies[0].receipt.state : f.queue().cards[0].state, "checking")
  }))
}

for (const status of ["active", "paused", "off", "older", "unknown", "exception", "foreign", "timeout", "denied", "changed"]) {
  test(`matching activation conflict with account evidence: ${status}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    const requested = { connection_id: account_id, defaults_revision: 8 }
    const confirmed = { account_id, sender_urn, status: "active", revision: 2, defaults_revision: 8,
      inherits: true, exceptions: null, defaults_current_revision: 8 }
    const account = f.responses[lookup]
    f.responses[tool] = () => {
      if (status === "changed") f.sender.member_urn = "urn:li:fsd_profile:replacement"
      return { defaults_revision: 8, results: [{ account_id, sender_urn, result: "conflict", revision: status === "off" ? 0 : 2 }] }
    }
    if (status === "denied") f.refusals.set(lookup, "insufficient_scope")
    f.responses[lookup] = args => {
      switch (status) {
        case "paused": return { ...confirmed, status }
        case "off": return account(args)
        case "unknown": return { ...confirmed, status: "off", revision: 0, defaults_revision: null }
        case "older": return { ...confirmed, defaults_revision: 7 }
        case "foreign": return { ...confirmed, sender_urn: "another" }
        case "exception": return { ...confirmed, exceptions: { follow_up: 7 } }
        case "timeout": throw new Error("Offline")
        default: return confirmed
      }
    }
    await f.press("confirm")
    const entry = f.queue().activations[0]
    assert.equal(entry.state, status === "active" ? "applied" : ["paused", "off"].includes(status) ? "blocked" : "checking")
    assert.equal(entry.restage, status === "off" ? true : undefined)
    assert.deepEqual(f.sent(lookup), status === "changed" ? [] : [{ connection_id: account_id }])
    assert.equal(f.sent(tool).length, 1)
    if (status === "changed") f.sender.member_urn = sender_urn
    else assert.equal((await f.turn("ollie_stage_sequence", requested)).ok, status === "off")
    f.refusals.delete(lookup)
    f.responses[lookup] = () => confirmed
    await reloadOutreach(f)
    const after = f.queue().activations[0]
    assert.equal(after.state, status === "paused" ? "blocked" : status === "off" ? "new" : "applied")
    if (status !== "off") assert.equal(after.key, entry.key)
    assert.equal(after.restage, undefined)
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const outcome of ["active", "paused", "unavailable", "off"]) {
  test(`interrupted conflict check after reconnect: ${outcome}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    const args = { connection_id: account_id, defaults_revision: 8 }
    f.responses[tool] = () => ({ defaults_revision: 8, results: [{ account_id, sender_urn, result: "conflict", revision: 0 }] })
    const initial = f.responses[lookup]
    f.responses[lookup] = () => { throw new Error("Offline") }
    await f.press("confirm")
    const prior = f.queue().activations[0]
    assert.equal(prior.state, "checking")
    assert.equal((await f.turn("ollie_stage_sequence", args)).ok, false)
    if (outcome === "off") f.responses[lookup] = initial
    else if (outcome !== "unavailable") f.responses[lookup] = () => ({
      account_id, sender_urn, status: outcome, revision: 1, defaults_revision: 8, inherits: true, exceptions: null })
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Outreach")
    await f.press("tick")
    const recovered = f.queue().activations[0]
    assert.equal(recovered.key, prior.key)
    assert.equal(recovered.state, outcome === "active" ? "applied" : outcome === "unavailable" ? "checking" : "blocked")
    assert.equal(recovered.restage, outcome === "off" ? true : undefined)
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.equal((await f.turn("ollie_stage_sequence", args)).ok, outcome === "off")
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const reason of ["older", "newer", "changed defaults", "unexpected defaults", "unknown revision",
  "missing exceptions", "another account", "transport", "nonintegral", "invalid revision", "late rejection"]) {
  test(`account read after conflict preserves the approved revision: ${reason}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    const active = { account_id, sender_urn, status: "active", revision: 3, defaults_revision: 8,
      inherits: true, exceptions: null, defaults_current_revision: 8 }
    const off = f.responses[lookup]
    f.responses[tool] = () => {
      if (reason === "transport") throw new Error("Offline")
      const revision = reason === "nonintegral" ? 0.1 : reason === "invalid revision" ? -1 : reason === "changed defaults" ? 0 : 3
      return { defaults_revision: 8, results: [{ account_id, sender_urn, result: "conflict", revision }] }
    }
    f.responses[lookup] = args => {
      switch (reason) {
        case "older": return { ...active, revision: 2 }
        case "newer": return { ...active, revision: 4 }
        case "changed defaults": return { ...off(args) as object, defaults_current_revision: 9 }
        case "unexpected defaults": return { ...active, defaults_revision: 9 }
        case "unknown revision": return { ...active, revision: undefined }
        case "missing exceptions": return { ...active, exceptions: undefined }
        case "another account": return { ...active, account_id: "another" }
        case "late rejection": throw new Error("Offline")
        default: return off(args)
      }
    }
    await f.press("confirm")
    const prior = f.queue().activations[0]
    assert.equal(prior.state, reason === "newer" ? "applied" : "checking")
    assert.equal(prior.restage, undefined)
    if (reason === "late rejection") f.responses[lookup] = off
    await reloadOutreach(f)
    assert.equal(f.queue().activations[0].state, prior.state)
    assert.equal(f.queue().activations[0].key, prior.key)
    assert.equal(f.queue().activations[0].restage, undefined)
    f.defaults.revision++
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    const stage = () => f.turn("ollie_stage_sequence", { connection_id: account_id, defaults_revision: 9 })
    if (reason !== "newer") {
      assert.equal((await stage()).ok, false)
      f.responses[lookup] = () => ({ ...active, defaults_current_revision: 9 })
      await f.press("tick")
      assert.equal(f.queue().activations[0].state, "applied")
      assert.equal(f.queue().activations[0].conflictRevision, undefined)
    }
    assert.ok((await stage()).ok)
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const status of ["active", "paused", "off", "inconclusive", "foreign", "unknown"]) {
  test(`old sequence refusal is checked against the account: ${status}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    f.responses[tool] = () => { throw new Error("Offline") }
    await f.press("confirm")
    const saved = f.queue()
    const prior = saved.activations[0]
    prior.state = "blocked"
    prior.detail = "The account changed. Ask Ollie to prepare a new sequence review."
    if (status !== "unknown") prior.restage = true
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: saved } }))
    const account = f.responses[lookup]
    f.responses[lookup] = args => {
      if (status === "inconclusive") throw new Error("Offline")
      if (status === "off") return account(args)
      return { account_id, sender_urn: status === "foreign" ? "other" : sender_urn, status, revision: 3,
        defaults_revision: 8, inherits: true, exceptions: null }
    }
    await reloadOutreach(f)
    const recovered = f.queue().activations[0]
    assert.equal(recovered.key, prior.key)
    assert.equal(recovered.state, status === "active" ? "applied" : ["paused", "off"].includes(status) ? "blocked" : "checking")
    assert.equal(recovered.restage, status === "off" ? true : undefined)
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.equal((await f.turn("ollie_stage_sequence", { connection_id: account_id, defaults_revision: 8 })).ok, status === "off")
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const later of ["checking", "applied", "blocked"]) {
  test(`older saved activation cannot replace a later ${later} decision`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    f.responses[tool] = () => { throw new Error("Offline") }
    await f.press("confirm")
    const saved = f.queue()
    const prior = saved.activations[0]
    const newer = JSON.parse(JSON.stringify(prior))
    newer.state = later
    newer.key = "later"
    newer.revision = newer.request.defaults_revision = newer.review.defaults_revision = 9
    saved.activations.push(newer)
    prior.state = "blocked"
    prior.detail = "The account changed. Ask Ollie to prepare a new sequence review."
    prior.restage = true
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: saved } }))
    await reloadOutreach(f)
    const args = { connection_id: f.sender.connection_id, defaults_revision: 8 }
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.equal((await f.turn("ollie_stage_sequence", args)).ok, false)
    assert.equal(f.queue().activations[1].state, later)
    assert.equal(f.queue().activations[1].key, newer.key)
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const status of ["active", "paused", "off", "offline"]) {
  test(`older sequence check cannot erase a conflict when disconnected: ${status}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    const prior = f.responses[lookup]
    const pause = gate()
    let held = false
    f.responses[tool] = () => ({ defaults_revision: 8, results: [{ account_id, sender_urn, result: "conflict", revision: 0 }] })
    f.responses[lookup] = async args => {
      held = true
      await pause.wait
      return prior(args)
    }
    try {
      await f.press("confirm")
      assert.ok(held)
      const saved = f.queue().activations[0]
      assert.equal(saved.state, "checking")
      assert.equal(saved.conflictRevision, 0)
      assert.equal(saved.restage, undefined)
      f.responses[lookup] = args => {
        if (status === "offline") throw new Error("Offline")
        if (status === "off") return prior(args)
        return { account_id, sender_urn, status, revision: 4, defaults_revision: 8, inherits: true, exceptions: null }
      }
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
      await f.press("tab", "Outreach")
      await f.press("tick")
      assert.equal(f.queue().activations[0].state, status === "active" ? "applied" : status === "offline" ? "checking" : "blocked")
    } finally { pause.release(); await flush() }
    const recovered = f.queue().activations[0]
    assert.equal(recovered.state, status === "active" ? "applied" : status === "offline" ? "checking" : "blocked")
    assert.equal(recovered.restage, status === "off" ? true : undefined)
    assert.equal(recovered.conflictRevision, status === "offline" ? 0 : undefined)
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const detail of [
  "This is outside the sender’s working hours.",
  "This sender has reached the weekly invitation limit.",
  "This sender has reached the monthly invitation limit.",
  "This sender has used today’s invitation allowance.",
  "This sender has used today’s request allowance.",
  "Sending is paused for this LinkedIn sender.",
  "The LinkedIn approval ended. Review it in S’more.",
  "This is outside the sender’s working hours. Ask Ollie to prepare a new review when ready.",
]) {
  test(`saved refusal before restaging support: ${detail}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "enrollment")
    f.refusals.set(tool, "outside_window")
    await f.press("confirm")
    f.refusals.delete(tool)
    const queue = f.queue()
    const prior = queue.cards[0]
    delete prior.restage
    prior.detail = detail
    assert.equal(prior.state, "blocked")
    assert.equal(prior.key, f.sent(tool)[0].idempotency_key)
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: queue } }))
    await reloadOutreach(f)
    const people = "smore_list_linkedin_people"
    f.responses[people] = args => args.cursor ? { items: [{ linkedin_url: prior.profile_url, state: "invite_sent" }] } :
      { items: [], next_cursor: "another" }
    assert.equal((await stageSam(f)).value.staged, 0)
    f.responses[people] = () => ({ items: [] })
    assert.equal((await stageSam(f)).value.staged, 1)
    assert.equal((await stageSam(f)).value.staged, 0)
    assert.deepEqual(f.queue().enrollments, queue.enrollments)
    assert.equal(f.queue().cards[0].key, prior.key)
    assert.equal(f.queue().cards[0].state, "blocked")
    assert.notEqual(f.queue().cards[1].row_id, prior.row_id)
    await f.press("batch")
    await f.press("cancel")
    assert.equal(f.sent(tool).length, 1)
    await f.press("batch")
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 2)
    assert.notEqual(f.sent(tool)[1].idempotency_key, prior.key)
    assert.equal(f.sent(tool)[1].rows.length, 1)
    assert.equal(f.sent(tool)[1].rows[0].profile_url, prior.profile_url)
    assert.equal((await stageSam(f)).value.staged, 0)
  }))
}

for (const detail of [
  "This is outside the sender’s working hours.",
  "This sender has reached the weekly invitation limit.",
  "This sender has reached the monthly invitation limit.",
  "This sender has used today’s invitation allowance.",
  "This sender has used today’s request allowance.",
  "Sending is paused for this LinkedIn sender.",
  "The LinkedIn approval ended. Review it in S’more.",
  "The saved settings changed. Ask Ollie to prepare a new review when ready.",
]) {
  test(`saved temporary sequence refusal needs a new review: ${detail}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    f.refusals.set(tool, "outside_window")
    await f.press("confirm")
    f.refusals.delete(tool)
    const queue = f.queue()
    const prior = queue.activations[0]
    assert.equal(prior.state, "blocked")
    prior.detail = detail
    delete prior.restage
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: queue } }))
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    const args = { connection_id: prior.sender, defaults_revision: prior.revision }
    const stage = () => f.turn("ollie_stage_sequence", args)
    const preview = "smore_preview_linkedin_template"
    assert.equal((await stage()).ok, false)
    assert.deepEqual(f.queue(), queue)
    assert.ok((await f.turn(preview, { name: "after_accept", person_id: f.person_id })).ok)
    const count = f.sent(preview).length
    assert.ok((await stage()).ok)
    assert.equal(f.sent(preview).length, count + f.defaults.steps.length)
    assert.equal(f.queue().activations.length, 1)
    const next = f.queue().activations[0]
    assert.equal(next.state, "new")
    assert.equal(next.key, undefined)
    assert.deepEqual(next.review, prior.review)
    assert.equal((await stage()).ok, false)
    await f.press("tab", "Outreach")
    await f.press("sequence:8")
    await f.press("cancel")
    assert.equal(f.sent(tool).length, 1)
    await f.press("sequence:8")
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 2)
    assert.equal(f.queue().activations[0].state, "applied")
    assert.notEqual(f.queue().activations[0].key, prior.key)
  }))
}

for (const reason of ["member", "checking", "applied", "unknown", "paused", "permission", "later revision", "other pending"]) {
  test(`saved sequence stays locked: ${reason}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    f.refusals.set(tool, "outside_window")
    await f.press("confirm")
    const queue = f.queue()
    const prior = queue.activations[0]
    delete prior.restage
    prior.detail = "This is outside the sender’s working hours."
    if (reason === "member") prior.review.sender.member_urn = "other"
    if (reason === "checking" || reason === "applied") prior.state = reason
    if (reason === "unknown") prior.detail += " Check this account."
    if (reason === "paused") prior.detail = "S’more saved the sequence and kept this account paused."
    if (reason === "permission") prior.detail = "You need approval access for this sender."
    if (reason === "later revision" || reason === "other pending") {
      const other = JSON.parse(JSON.stringify(prior))
      other.key = "other-key"
      other.state = reason === "other pending" ? "checking" : "applied"
      other.revision = other.review.defaults_revision = other.request.defaults_revision = reason === "other pending" ? 7 : 9
      queue.activations.push(other)
    }
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: queue } }))
    await f.press("reload")
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.equal((await f.turn("ollie_stage_sequence", { connection_id: prior.sender, defaults_revision: 8 })).error, "revision_conflict")
    assert.deepEqual(f.queue().activations.map(a => [a.key, a.state]), queue.activations.map(a => [a.key, a.state]))
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const reason of ["changed sender", "checking", "enrolled", "different approval", "row block", "unknown", "access", "stopped"]) {
  test(`saved refusal does not replace ${reason}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "enrollment")
    f.refusals.set(tool, "outside_window")
    await f.press("confirm")
    const queue = f.queue()
    const prior = queue.cards[0]
    delete prior.restage
    prior.detail = "This is outside the sender’s working hours."
    if (reason === "changed sender") queue.enrollments[0].sender_urn = "another"
    if (reason === "checking" || reason === "enrolled") prior.state = reason
    if (reason === "different approval") prior.detail = "A different message is already approved for this person."
    if (reason === "row block") prior.detail = "S’more blocked this enrollment. Check the person in S’more."
    if (reason === "unknown") prior.detail += " Check the campaign."
    if (reason === "access") prior.detail = "Choose a LinkedIn sender you can use."
    if (reason === "stopped") prior.detail = "Outreach stopped for this person. Check the campaign in S’more."
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: queue } }))
    await reloadOutreach(f)
    assert.equal((await stageSam(f)).value.staged, 0)
    assert.equal(f.queue().cards.length, 1)
    assert.equal(f.queue().cards[0].key, prior.key)
    assert.equal(f.sent(tool).length, 1)
  }))
}

test("a confirmed per-account conflict needs fresh sequence previews and another explicit approval", () => windowTest(async f => {
  const tool = "smore_apply_linkedin_automation"
  const account_id = f.sender.connection_id
  const stage = () => f.turn("ollie_stage_sequence", { connection_id: account_id, defaults_revision: 8 })
  assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
  assert.ok((await stage()).ok)
  const apply = f.responses[tool]
  f.responses[tool] = () => ({ defaults_revision: 8, results: [{ account_id, sender_urn: f.sender.member_urn, result: "conflict" }] })
  await f.press("tab", "Outreach")
  await f.press("sequence:8")
  await f.press("confirm")
  const refused = f.queue().activations[0]
  assert.equal(refused.state, "blocked")
  assert.equal(refused.restage, true)
  f.responses[tool] = apply
  await reloadOutreach(f)
  const previews = f.sent("smore_preview_linkedin_template").length
  assert.ok((await stage()).ok)
  assert.equal(f.sent("smore_preview_linkedin_template").length, previews + f.defaults.steps.length)
  await f.press("sequence:8")
  await f.press("cancel")
  assert.equal(f.sent(tool).length, 1)
  await f.press("sequence:8")
  await f.press("confirm")
  assert.equal(f.sent(tool).length, 2)
  assert.notEqual(f.queue().activations[0].key, refused.key)
  assert.equal(f.queue().activations[0].state, "applied")
}))

for (const code of ["revision_conflict", "rate_limited", "credits_required", "insufficient_credits", "paused"]) {
  test(`a definite ${code} permits a fresh sequence review without repeating the apply`, () => windowTest(async f => {
    const tool = "smore_apply_linkedin_automation"
    const args = { connection_id: f.sender.connection_id, defaults_revision: f.defaults.revision }
    const stage = () => f.turn("ollie_stage_sequence", args)
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    assert.ok((await stage()).ok)
    f.refusals.set(tool, code)
    await f.press("tab", "Outreach")
    await f.press("sequence:8")
    await f.press("confirm")
    const refused = f.queue().activations[0]
    assert.equal(refused.state, "blocked")
    assert.match(refused.detail, code.includes("credits") ? /credit/ : code === "revision_conflict" ? /changed/i :
      code === "paused" ? /paused/ : /wait/i)
    f.refusals.delete(tool)
    await reloadOutreach(f)
    assert.equal(f.sent(tool).length, 1)
    assert.ok((await stage()).ok)
    await f.press("sequence:8")
    await f.press("cancel")
    assert.equal(f.sent(tool).length, 1)
    await f.press("sequence:8")
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 2)
    assert.equal(f.queue().activations[0].state, "applied")
    assert.notEqual(f.queue().activations[0].key, refused.key)
    assert.equal((await stage()).ok, false)
  }))
}

for (const code of ["daily_limit", "outside_window", "ended_approval", "credits_required", "insufficient_credits", "paused"]) {
  test(`leads refused for ${code} can be staged again after a fresh People check and need new approval`, () => windowTest(async f => {
    const tool = "smore_append_linkedin_campaign"
    assert.equal((await stageSam(f)).value.staged, 1)
    f.refusals.set(tool, code)
    await f.press("tab", "Outreach")
    await f.press("batch")
    await f.press("confirm")
    const refused = f.queue().cards[0]
    assert.equal(refused.state, "blocked")
    assert.match(refused.detail, code.includes("credits") ? /credit/ : code === "paused" ? /paused/ :
      code === "daily_limit" ? /allowance/ : code === "ended_approval" ? /ended/ : /working hours/)
    f.refusals.delete(tool)
    await reloadOutreach(f)
    const people = f.responses.smore_list_linkedin_people
    f.responses.smore_list_linkedin_people = () => ({ items: [{ linkedin_url: f.lead.profile_url, state: "invite_queued" }] })
    assert.equal((await stageSam(f)).value.staged, 0)
    f.responses.smore_list_linkedin_people = people
    assert.equal((await stageSam(f)).value.staged, 1)
    assert.equal((await stageSam(f)).value.staged, 0)
    await f.press("batch")
    await f.press("cancel")
    assert.equal(f.sent(tool).length, 1)
    await f.press("batch")
    await f.press("confirm")
    const [first, second] = f.sent(tool)
    assert.equal(first.idempotency_key, refused.key)
    assert.notEqual(second.idempotency_key, first.idempotency_key)
    assert.equal(second.rows.length, 1)
    assert.equal(second.rows[0].profile_url, f.lead.profile_url)
    assert.equal((await stageSam(f)).value.staged, 0)
    assert.equal(f.sent(tool).length, 2)
  }))
}

test("uncertain sequence responses and row-level blocks cannot be staged over", () => windowTest(async f => {
  const tool = "smore_apply_linkedin_automation"
  const stage = () => f.turn("ollie_stage_sequence", { connection_id: f.sender.connection_id, defaults_revision: 8 })
  await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })
  assert.ok((await stage()).ok)
  f.responses[tool] = () => { throw new Error("Offline") }
  await f.press("tab", "Outreach")
  await f.press("sequence:8")
  await f.press("confirm")
  assert.equal(f.queue().activations[0].state, "checking")
  assert.equal((await stage()).ok, false)
  assert.equal((await stageSam(f)).value.staged, 1)
  const row = f.queue().cards[0]
  f.responses.smore_append_linkedin_campaign = () => ({ campaign_id: "campaign", revision: 5, added_row_ids: [],
    already_present_row_ids: [], conflicting_row_ids: [], blocked_row_ids: [row.row_id] })
  await f.press("batch")
  await f.press("confirm")
  await f.press("tick")
  assert.equal(f.queue().cards[0].state, "blocked")
  assert.equal((await stageSam(f)).value.staged, 0)
  assert.equal(f.sent(tool).length, 1)
  assert.equal(f.sent("smore_append_linkedin_campaign").length, 1)
}))

for (const when of ["after the last tick", "while confirming"]) {
  for (const action of ["reply", "enrollment"]) {
    test(`a missing count ${when} excludes learning from the ${action} and the saved request`, () => windowTest(async f => {
      await f.press("tab", "Settings")
      await f.press("learning")
      const { confirmed_linkedin_sends_count: _, ...sender } = f.sender
      const removeCount = () => { f.responses.smore_list_linkedin_connections = () => ({ connections: [sender] }) }
      if (when === "after the last tick") removeCount()
      if (action === "reply") await reviewSam(f)
      else {
        await f.press("tab", "Outreach")
        assert.equal((await stageSam(f)).value.staged, 1)
        await f.press("batch")
      }
      if (when === "while confirming") {
        assert.match(f.words(), /only after confirmed delivery/)
        removeCount()
      } else assert.match(f.words(), /Learning is off/)
      await f.press("confirm")
      const tool = action === "reply" ? "smore_submit_linkedin_message" : "smore_append_linkedin_campaign"
      const sent = f.sent(tool)
      assert.equal(sent.length, 1)
      for (const value of [sent, f.dispatched, f.queue()]) assert.doesNotMatch(JSON.stringify(value), /voice_confirmation|signal_context/)
      assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled, true)
      await f.press("tab", "Settings")
      assert.match(f.words(), /Learning is unavailable/)
      assert.doesNotMatch(f.words(), /7 \/ 100 confirmed sends/)
      assert.equal(f.control("learning").checked, true)
    }))
  }
}

for (const action of ["reply", "enrollment"]) for (const latest of ["missing", "positive", "restored"]) {
  test(`out-of-order count reads during ${action} persistence with ${latest} support`, () => windowTest(async f => {
    const send = action === "reply" ? "smore_submit_linkedin_message" : "smore_append_linkedin_campaign"
    const draft = "smore_draft_linkedin_message"
    const list = "smore_list_linkedin_connections"
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tab", "Outreach")
    await f.press("tick")
    await f.press("tab", "Settings")
    await f.press("learning")
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      assert.equal((await stageSam(f)).value.staged, 1)
      await f.press("batch")
    }
    let resume!: () => void
    const held = new Promise<void>(resolve => { resume = resolve })
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const result = await run(spec)
      if (JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") await held
      return result
    } })
    await f.press("confirm")
    assert.match(JSON.stringify(f.queue()), /voice_confirmation/)
    const input = { type: "invite", source_text: "Hello Sam" }
    const { confirmed_linkedin_sends_count: _, ...missing } = f.sender
    const available = f.responses[list]
    let release!: () => void
    f.responses[list] = () => new Promise(resolve => { release = () => resolve(available({})) })
    f.responses[draft] = args => ({ ...input, draft_id: args.idempotency_key, platform: "linkedin", state: "ready", options: [] })
    const first = f.start(draft, { ...input, idempotency_key: "first" })
    await flush()
    assert.equal(typeof release, "function")
    f.responses[list] = latest === "positive" ? available : () => ({ connections: [missing] })
    assert.ok((await f.turn(draft, { ...input, idempotency_key: "second" })).ok)
    if (latest === "restored") {
      f.responses[list] = available
      assert.ok((await f.turn(list)).ok)
    }
    release()
    await flush()
    const answer = f.peer().take(first)
    resume()
    await flush()
    assert.ok(answer)
    assert.equal(f.sent(send).length, latest === "positive" ? 1 : 0)
    if (latest === "positive") {
      assert.equal(f.sent(draft).length, 2)
      assert.ok(f.sent(draft).every(r => r.learning_threshold === 100))
      assert.match(JSON.stringify(f.sent(send)), /voice_confirmation/)
    } else {
      assert.doesNotMatch(JSON.stringify(f.sent(draft)), /learning_threshold|sender_urn/)
      assert.doesNotMatch(JSON.stringify(f.queue()), /voice_confirmation|signal_context/)
    }
    await f.press("tab", "Settings")
    assert.match(f.words(), latest === "missing" ? /Learning is unavailable/ : /100 \/ 100 confirmed sends/)
  }))
}

async function optOutElsewhere(f: Desktop) {
  const [_, directory] = JSON.parse(f.session)
  const other = OllieFolder(python, directory, f.session, () => true, (v, k) => validFile(v, k, citedSignal))
  const settings = await other.read("settings", JSON.parse(read(f.path("settings"))).sessions[f.session])
  assert.equal(settings.learningEnabled, true)
  await other.write("settings", { ...settings, learningEnabled: false })
}

for (const action of ["reply", "enrollment"]) for (const timing of ["before confirmation", "during persistence"]) {
  test(`another window opting out ${timing} prevents ${action} learning`, () => windowTest(async f => {
    await f.press("tab", "Outreach")
    const tool = action === "reply" ? "smore_submit_linkedin_message" : "smore_append_linkedin_campaign"
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tick")
    await f.press("tab", "Settings")
    await f.press("learning")
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      assert.equal((await stageSam(f)).value.staged, 1)
      await f.press("batch")
    }
    assert.match(f.words(), /only after confirmed delivery/)
    if (timing === "before confirmation") await optOutElsewhere(f)
    else {
      const service = f.ctx.GetService("Process")
      const run = service.RunAsync
      Object.assign(service, { async RunAsync(spec: ProcessSpec) {
        const result = await run(spec)
        if (JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") {
          Object.assign(service, { RunAsync: run })
          await optOutElsewhere(f)
        }
        return result
      } })
    }
    await f.press("confirm")
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled, false)
    assert.deepEqual(f.sent(tool), [])
    if (existsSync(f.path("queue"))) assert.doesNotMatch(read(f.path("queue")), /voice_confirmation|signal_context|checking/)
    await f.press("reload")
    await f.press("tab", "Settings")
    assert.equal(f.control("learning").checked, false)
    if (action === "reply") await reviewSam(f)
    else { await f.press("tab", "Outreach"); await f.press("batch") }
    assert.match(f.words(), /Learning is off/)
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 1)
    assert.doesNotMatch(JSON.stringify(f.sent(tool)), /voice_confirmation|signal_context/)
  }))
}

function renewOn(f: Desktop, tool: string, during: () => Promise<void>) {
  const http = f.ctx.GetService("Http")
  const fetch = http.FetchAsync
  const attempts: HttpRequest[] = []
  let renewals = 0
  let renewal: Promise<void> | undefined
  Object.assign(f.ctx.GetService("Secrets"), { SetAsync: async () => true })
  Object.assign(http, { async FetchAsync(req: HttpRequest) {
    if (req.url.endsWith("/oauth/token")) {
      renewals++
      renewal = during()
      await renewal
      return { status: 200, ok: true, json: { resource: f.resource, token_type: "Bearer",
        scope: blueprint.scopes.join(" "), access_token: f.access, refresh_token: f.refresh } }
    }
    if (req.json?.params.name === tool) {
      attempts.push(req)
      if (attempts.length === 1) return { status: 401 }
    }
    return fetch(req)
  } })
  return { attempts, renewals: () => renewals, renewed: () => renewal }
}

for (const action of ["reply", "enrollment"]) for (const change of ["opt-out", "missing count", "restored count", "unchanged consent"]) {
  test(`${action} renewal rechecks learning after ${change}`, () => windowTest(async f => {
    const tool = action === "reply" ? "smore_submit_linkedin_message" : "smore_append_linkedin_campaign"
    await f.press("tab", "Settings")
    await f.press("learning")
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      assert.equal((await stageSam(f)).value.staged, 1)
      await f.press("batch")
    }
    assert.match(f.words(), /only after confirmed delivery/)
    const { attempts, renewals, renewed } = renewOn(f, tool, async () => {
      if (change === "opt-out") await optOutElsewhere(f)
      if (change.endsWith("count")) {
        const { confirmed_linkedin_sends_count: _, ...sender } = f.sender
        f.responses.smore_list_linkedin_connections = () => ({ connections: [sender] })
        if (change === "restored count") {
          assert.ok((await f.turn("smore_list_linkedin_connections")).ok)
          f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender] })
          assert.ok((await f.turn("smore_list_linkedin_connections")).ok)
        }
      }
    })
    await f.press("confirm")
    await renewed()
    await flush()
    assert.equal(renewals(), 1)
    assert.match(JSON.stringify(attempts[0].json), /voice_confirmation/)
    const key = attempts[0].json.params.arguments.idempotency_key
    assert.equal(attempts[0].headers?.["Idempotency-Key"], key)
    if (change === "unchanged consent") {
      assert.equal(attempts.length, 2)
      assert.deepEqual(attempts[1].json, attempts[0].json)
      assert.equal(attempts[1].headers?.["Idempotency-Key"], key)
      assert.equal(f.sent(tool).length, 1)
      await f.press("reload")
      assert.equal(action === "reply" ? f.queue().replies[0].receipt.state : f.queue().cards[0].state, "checking")
      assert.equal(attempts.length, 2)
      return
    }
    assert.equal(attempts.length, 1)
    assert.deepEqual(f.sent(tool), [])
    assert.match(f.words(), /learning settings/)
    assert.doesNotMatch(JSON.stringify(f.queue()), /voice_confirmation|signal_context|checking/)
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    await f.press("reload")
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      await f.press("batch")
    }
    if (change === "restored count") assert.match(f.words(), /only after confirmed delivery/)
    else assert.match(f.words(), /Learning is off/)
    assert.equal(attempts.length, 1)
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 1)
    assert.notEqual(f.sent(tool)[0].idempotency_key, key)
    if (change === "restored count") assert.match(JSON.stringify(f.sent(tool)), /voice_confirmation/)
    else assert.doesNotMatch(JSON.stringify(f.sent(tool)), /voice_confirmation|signal_context/)
  }))
}

for (const action of ["reply", "enrollment"]) {
  test(`a service error named approval_changed cannot release an uncertain ${action}`, () => windowTest(async f => {
    const tool = action === "reply" ? "smore_submit_linkedin_message" : "smore_append_linkedin_campaign"
    await f.press("tab", "Settings")
    await f.press("learning")
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      assert.equal((await stageSam(f)).value.staged, 1)
      await f.press("batch")
    }
    f.refusals.set(tool, "approval_changed")
    await f.press("confirm")
    assert.doesNotMatch(f.words(), /learning settings/)
    const key = f.sent(tool)[0].idempotency_key
    await reloadOutreach(f)
    const q = f.queue()
    assert.equal(action === "reply" ? q.replies[0].key : q.enrollments[0].key, key)
    assert.equal(action === "reply" ? q.replies[0].receipt.state : q.cards[0].state, "checking")
    assert.equal(f.sent(tool).length, 1)
  }))
}

for (const stage of ["draft", "poll"]) {
  test(`a personalized ${stage} stops if another window opts out during renewal`, () => windowTest(async f => {
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tab", "Settings")
    await f.press("learning")
    const draft = "smore_draft_linkedin_message"
    const tool = stage === "draft" ? draft : "smore_get_draft"
    const { attempts, renewals } = renewOn(f, tool, () => optOutElsewhere(f))
    const answer = await f.turn(draft, { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-renewal" })
    assert.equal(renewals(), 1)
    assert.equal(attempts.length, 1)
    assert.deepEqual(f.sent(tool), [])
    assert.equal(answer.ok, false)
    assert.equal(f.control("learning").checked, false)
  }))

  test(`another window opting out prevents a personalized ${stage}`, () => windowTest(async f => {
    await f.press("tab", "Outreach")
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tick")
    await f.press("tab", "Settings")
    await f.press("learning")
    const draft = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft" }
    const receipt = { draft_id: "pending" }
    f.responses[draft] = () => ({ ...receipt, platform: "linkedin", type: "invite", state: "queued", poll_after_s: 125 })
    if (stage === "poll") assert.ok((await f.turn(draft, args)).ok)
    await optOutElsewhere(f)
    const now = Date.now
    Date.now = () => now() + 126000
    try {
      const result = stage === "poll" ? await f.turn("ollie_check_draft", receipt) : await f.turn(draft, args)
      assert.equal(result.ok, false)
    } finally { Date.now = now }
    assert.equal(f.sent(draft).length, stage === "poll" ? 1 : 0)
    assert.deepEqual(f.sent("smore_get_draft"), [])
    assert.equal(f.control("learning").checked, false)
  }))
}

for (const code of ["credits_required", "insufficient_credits", "daily_limit", "paused", "charge_pending"]) {
  test(`reply ${code} preserves the original key and the appropriate delivery state`, () => windowTest(async f => {
    const tool = "smore_submit_linkedin_message"
    f.refusals.set(tool, code)
    await reviewSam(f)
    await f.press("confirm")
    const first = f.sent(tool)[0]
    f.refusals.delete(tool)
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Outreach")
    await f.press("tick")
    const saved = f.queue().replies[0]
    assert.equal(saved.key, first.idempotency_key)
    assert.equal(saved.receipt.state, code === "charge_pending" ? "checking" : "blocked")
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    assert.equal(f.sent(tool).length, 1)
    if (code === "charge_pending") {
      await f.press("tab", "Inbox")
      await f.press(JSON.stringify([f.sender.member_urn, saved.args.conversation_urn, ""]))
      assert.equal(f.tree().some(w => w.key === "reply:input"), false)
      return
    }
    if (code.includes("credits")) assert.match(saved.receipt.detail!, /credit/)
    if (code === "paused") assert.match(saved.receipt.detail!, /paused/)
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, saved.args.conversation_urn, ""]))
    assert.ok(f.words().includes(saved.receipt.detail!))
    assert.equal(f.control("reply:input").editor!.Text(), "")
    await f.press("refresh")
    assert.ok(f.words().includes(saved.receipt.detail!))
    await f.press("back")
    await reviewSam(f)
    assert.equal(f.sent(tool).length, 1)
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 2)
    assert.notEqual(f.sent(tool)[1].idempotency_key, saved.key)
    assert.equal(f.words().includes(saved.receipt.detail!), false)
  }))
}

for (const outcome of ["credits_required", "insufficient_credits", "queued", "write failure"]) {
  test(`reconnect overlaps the final reply save: ${outcome}`, () => windowTest(async f => {
    const tool = "smore_submit_linkedin_message"
    const lookup = "smore_get_linkedin_reply"
    const ack = { reply_id: "one", run_id: "approved" }
    if (outcome === "queued") {
      f.responses[tool] = () => ack
      f.responses[lookup] = () => ({ ...ack, conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming", delivery: "sent" })
    } else f.refusals.set(tool, outcome === "write failure" ? "credits_required" : outcome)
    await reviewSam(f)
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    let writes = 0
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      if (JSON.parse(spec.stdin!).updates?.[0]?.name === "queue" && ++writes === 2) {
        await held
        if (outcome === "write failure") throw new Error("Write failed")
      }
      return run(spec)
    } })
    try {
      await f.press("confirm")
      assert.equal(writes, 2)
      assert.deepEqual(f.queue().replies[0].receipt, { state: "checking" })
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
    } finally { release(); await flush() }
    const reply = f.queue().replies[0]
    assert.equal(reply.key, f.sent(tool)[0].idempotency_key)
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, reply.args.conversation_urn, ""]))
    if (outcome === "write failure") {
      assert.equal(reply.receipt.state, "checking")
      assert.equal(f.tree().some(w => w.key === "reply:input"), false)
      await f.press("check")
      assert.match(f.words(), /Checking delivery/)
    } else {
      assert.equal(reply.receipt.state, outcome === "queued" ? "sent" : "blocked")
      if (outcome !== "queued") {
        assert.match(reply.receipt.detail!, /credit/)
        assert.ok(f.words().includes(reply.receipt.detail!))
      }
      assert.equal(f.control("reply:input").editor!.Text(), "")
    }
    assert.deepEqual(f.sent(lookup), outcome === "queued" ? [{ reply_id: ack.reply_id }] : [])
    assert.equal(f.sent(tool).length, 1)
  }))
}

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

async function olderReceipt(f: Desktop) {
  const args = { connection_id: f.sender.connection_id, conversation_urn: "older-thread", expected_inbound_urn: "previous", body: "Hi" }
  const receipt = { state: "queued", receiptId: "older", runId: "older-run" }
  const replies = [{ key: "prior", args, receipt }]
  writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), replies } } }))
  const polling = gate()
  const saving = gate()
  const service = f.ctx.GetService("Process")
  const run = service.RunAsync
  let held = false
  Object.assign(service, { async RunAsync(spec: ProcessSpec) {
    const update = JSON.parse(spec.stdin!).updates?.[0]
    if (!held && update?.name === "queue" && JSON.parse(update.write).sessions[f.session].replies.at(-1).receipt.state === "sent") {
      held = true
      await saving.wait
    }
    return run(spec)
  } })
  f.responses.smore_get_linkedin_reply = async ({ reply_id }) => {
    if (reply_id === "older") {
      await polling.wait
      return { ...args, reply_id, run_id: "older-run", delivery: "sent" }
    }
    return { reply_id, run_id: "new-run", conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming", delivery: "sent" }
  }
  f.peer().disconnect()
  assert.ok((await f.turn()).ok)
  assert.deepEqual(f.sent("smore_get_linkedin_reply"), [{ reply_id: "older" }])
  return { polling, saving, held: () => held }
}

for (const outcome of ["acknowledged", "credits_required", "insufficient_credits", "charge_pending", "offline", "changed file"]) {
  test(`reconnect with a reply result queued behind another receipt: ${outcome}`, () => windowTest(async f => {
    const { polling, saving, held } = await olderReceipt(f)
    const submit = "smore_submit_linkedin_message"
    const lookup = "smore_get_linkedin_reply"
    const http = f.ctx.GetService("Http")
    const fetch = http.FetchAsync
    const reply = gate()
    Object.assign(http, { async FetchAsync(req: HttpRequest) {
      if (req.json?.params.name === submit) {
        polling.release()
        await reply.wait
      }
      return fetch(req)
    } })
    if (outcome === "changed file") {
      f.refusals.set(submit, "credits_required")
      const service = f.ctx.GetService("Process")
      const run = service.RunAsync
      Object.assign(service, { async RunAsync(spec: ProcessSpec) {
        const update = JSON.parse(spec.stdin!).updates?.[0]
        if (update?.name === "queue" && JSON.parse(update.write).sessions[f.session].replies[0].receipt.state === "blocked") {
          writeFileSync(f.path("queue"), read(f.path("queue")) + "\n")
        }
        return run(spec)
      } })
    } else if (outcome === "acknowledged") f.responses[submit] = () => ({ reply_id: "new", run_id: "new-run" })
    else if (outcome !== "offline") f.refusals.set(submit, outcome)
    await reviewSam(f)
    try {
      await f.press("confirm")
      assert.equal(held(), true)
      reply.release()
      await flush()
      assert.equal(f.sent(submit).length, 1)
      assert.deepEqual(f.queue().replies.map(r => r.receipt.state), ["checking", "queued"])
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
    } finally { reply.release(); saving.release(); await flush() }
    const [current, older] = f.queue().replies
    if (outcome === "changed file") assert.ok(read(f.path("queue")).endsWith("\n"))
    assert.equal(older.receipt.state, "sent")
    assert.equal(current.key, f.sent(submit)[0].idempotency_key)
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, current.args.conversation_urn, ""]))
    if (outcome === "acknowledged") {
      assert.deepEqual(current.receipt, { state: "sent", receiptId: "new", runId: "new-run" })
      assert.equal(f.control("reply:input").editor!.Text(), "")
    } else if (outcome.includes("credits")) {
      assert.equal(current.receipt.state, "blocked")
      assert.match(current.receipt.detail!, /credit/)
      assert.ok(f.words().includes(current.receipt.detail!))
      assert.equal(f.control("reply:input").editor!.Text(), "")
    } else {
      assert.deepEqual(current.receipt, { state: "checking" })
      assert.equal(f.tree().some(w => w.key === "reply:input"), false)
      await f.press("check")
    }
    assert.deepEqual(f.sent(lookup).map(r => r.reply_id), outcome === "acknowledged" ? ["older", "new"] : ["older"])
    assert.equal(f.sent(submit).length, 1)
  }))
}

for (const reconnect of [true, false]) {
  test(`learning opt-out queued behind a receipt ${reconnect ? "across reconnect" : "with a live session"}`, () => windowTest(async f => {
    const { polling, saving, held } = await olderReceipt(f)
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tab", "Settings")
    await f.press("learning")
    const saved = () => JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled
    assert.equal(saved(), true)
    try {
      polling.release()
      await flush()
      assert.equal(held(), true)
      await f.press("learning")
      if (reconnect) {
        f.peer().disconnect()
        assert.ok((await f.turn()).ok)
      }
    } finally { saving.release(); await flush() }
    assert.equal(f.queue().replies[0].receipt.state, "sent")
    assert.equal(saved(), false)
    await f.press("tab", "Settings")
    assert.equal(f.control("learning").checked, false)
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-after-opt-out" }
    assert.equal((await f.turn("smore_draft_linkedin_message", args)).value.state, "ready")
    assert.deepEqual(f.sent("smore_draft_linkedin_message"), [args])
    await reviewSam(f)
    assert.match(f.words(), /Learning is off/)
    await f.press("confirm")
    assert.equal(f.sent("smore_submit_linkedin_message").length, 1)
    assert.doesNotMatch(JSON.stringify(f.queue().replies[0]), /voice_confirmation/)
  }))
}

for (const action of ["opt-in", "approval", "staging"]) {
  test(`${action} queued behind a receipt cannot start after disconnect`, () => windowTest(async f => {
    const { polling, saving, held } = await olderReceipt(f)
    if (action === "approval") await reviewSam(f)
    else if (action === "opt-in") await f.press("tab", "Settings")
    const evidence = await f.turn("smore_lookup_linkedin_post_comments")
    const { signal_type, observed_at } = evidence.value
    try {
      polling.release()
      await flush()
      assert.equal(held(), true)
      if (action === "staging") {
        f.start("ollie_stage_leads", { connection_id: f.sender.connection_id, leads: [{ ...f.lead, signal_type, observed_at }] })
        await flush()
        assert.ok(f.sent("smore_list_linkedin_people").length > 0)
      } else await f.press(action === "approval" ? "confirm" : "learning")
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
    } finally { saving.release(); await flush() }
    assert.equal(existsSync(f.path("settings")), false)
    assert.deepEqual(f.queue().cards, [])
    assert.deepEqual(f.queue().replies.map(r => [r.key, r.receipt.state]), [["prior", "sent"]])
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
    await f.press("tab", "Settings")
    assert.equal(f.control("learning").checked, false)
  }))
}

test("a reply result queued behind cancelled staging survives a background preference save and disconnect", () => windowTest(async f => {
  const hourly = await hourlyTick(f)
  const policy = "smore_get_linkedin_activity_policy"
  const submit = "smore_submit_linkedin_message"
  const lookup = "smore_get_linkedin_reply"
  const reading = gate()
  const sending = gate()
  const saving = gate()
  const service = f.ctx.GetService("Process")
  const run = service.RunAsync
  let held = false
  Object.assign(service, { async RunAsync(spec: ProcessSpec) {
    if (JSON.parse(spec.stdin!).updates?.[0]?.name === "settings") {
      held = true
      await saving.wait
    }
    return run(spec)
  } })
  const http = f.ctx.GetService("Http")
  const fetch = http.FetchAsync
  Object.assign(http, { async FetchAsync(req: HttpRequest) {
    if (req.json?.params.name === policy) await reading.wait
    return fetch(req)
  } })
  f.refusals.set(policy, "charge_pending")
  f.responses[submit] = async () => { await sending.wait; return { reply_id: "new", run_id: "new-run" } }
  f.responses[lookup] = () => ({ reply_id: "new", run_id: "new-run", delivery: "sent",
    conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming" })
  try {
    const refresh = hourly()
    await flush()
    await reviewSam(f)
    await f.press("confirm")
    assert.equal(f.sent(submit).length, 1)
    reading.release()
    await refresh
    assert.equal(held, true)
    f.refusals.delete(policy)
    const { signal_type, observed_at } = (await f.turn("smore_lookup_linkedin_post_comments")).value
    f.start("ollie_stage_leads", { connection_id: f.sender.connection_id, leads: [{ ...f.lead, signal_type, observed_at }] })
    await flush()
    assert.ok(f.sent("smore_list_linkedin_people").length > 0)
    sending.release()
    await flush()
    assert.equal(f.queue().replies[0].receipt.state, "checking")
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
  } finally { reading.release(); sending.release(); saving.release(); await flush() }
  assert.deepEqual(f.queue().cards, [])
  assert.equal(f.sent(submit).length, 1)
  assert.deepEqual(f.sent(lookup), [{ reply_id: "new" }])
  assert.deepEqual(f.queue().replies[0].receipt, { state: "sent", receiptId: "new", runId: "new-run" })
}))

test("learning opt-out queued behind a background preference save survives reconnect", () => windowTest(async f => {
  f.sender.confirmed_linkedin_sends_count = 100
  await f.press("tab", "Settings")
  await f.press("learning")
  const hourly = await hourlyTick(f)
  const service = f.ctx.GetService("Process")
  const run = service.RunAsync
  const saving = gate()
  let writes = 0
  Object.assign(service, { async RunAsync(spec: ProcessSpec) {
    if (JSON.parse(spec.stdin!).updates?.[0]?.name === "settings" && ++writes === 1) await saving.wait
    return run(spec)
  } })
  const policy = "smore_get_linkedin_activity_policy"
  f.refusals.set(policy, "charge_pending")
  try {
    await hourly()
    assert.equal(writes, 1)
    assert.equal(f.control("learning").checked, true)
    await f.press("learning")
    assert.equal(writes, 1)
    f.refusals.delete(policy)
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
  } finally { saving.release(); await flush() }
  const settings = JSON.parse(read(f.path("settings"))).sessions[f.session]
  assert.equal(settings.tickCadence, 0)
  assert.equal(settings.learningEnabled, false)
  await f.press("tab", "Settings")
  assert.equal(f.control("learning").checked, false)
  assert.equal(writes, 2)
}))

test("a refused reply explanation belongs only to its original message", () => windowTest(async f => {
  f.refusals.set("smore_submit_linkedin_message", "credits_required")
  await reviewSam(f)
  await f.press("confirm")
  const row = (f.responses.smore_list_linkedin_conversations({}) as { items: { last_message: object }[] }).items[0]
  const last = { ...row.last_message, urn: "changed", body: "Only Tuesday is possible." }
  f.responses.smore_list_linkedin_conversations = () => ({ items: [{ ...row, last_message: last }] })
  f.responses.smore_get_linkedin_conversation = () => ({ items: [last], inbox_complete: true })
  await f.press("refresh")
  assert.doesNotMatch(f.words(), /credit/)
  assert.match(f.words(), /Only Tuesday/)
  assert.equal(f.control("reply:input").editor!.Text(), "")
}))

for (const held of ["smore_get_linkedin_activity_policy", "smore_list_linkedin_conversations"]) {
  test(`Check delivery during an hourly wait for ${held} reads the receipt immediately`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const submit = "smore_submit_linkedin_message"
    const read = "smore_get_linkedin_reply"
    const ack = { reply_id: "one", run_id: "approved" }
    let delivery = "queued"
    f.responses[submit] = () => ack
    f.responses[read] = () => ({ ...ack, conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming", delivery })
    await reviewSam(f)
    await f.press("confirm")
    const previous = f.responses[held]
    let release!: () => void
    f.responses[held] = () => new Promise(resolve => { release = () => resolve(previous({})) })
    const check = hourly()
    await flush()
    try {
      assert.equal(typeof release, "function")
      assert.equal(f.sent(read).length, 2)
      assert.equal(f.queue().replies[0].receipt.state, "queued")
      delivery = "sent"
      await f.press("check")
      assert.equal(f.sent(read).length, 3)
      assert.equal(f.queue().replies[0].receipt.state, "sent")
      assert.ok(!f.words().includes("Check delivery"))
      assert.equal(f.control("reply:input").editor!.Text(), "")
    } finally { release(); await check }
    assert.equal(f.sent(submit).length, 1)
    assert.deepEqual(f.sent(read), Array(3).fill({ reply_id: ack.reply_id }))
  }))

  test(`reconnect settles a healthy receipt while ${held} is pending`, () => windowTest(async f => {
    const read = "smore_get_linkedin_reply"
    const args = { connection_id: f.sender.connection_id, conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming", body: "Hi" }
    const reply = { key: "approval", args, receipt: { state: "queued", receiptId: "one", runId: "run" } }
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), replies: [reply] } } }))
    const answer = f.responses[held]
    let release!: () => void
    f.responses[held] = () => new Promise(resolve => { release = () => resolve(answer({})) })
    f.responses[read] = () => ({ ...args, reply_id: "one", run_id: "run", delivery: "sent" })
    f.peer().disconnect()
    await flush()
    try {
      assert.ok((await f.turn()).ok)
      assert.equal(typeof release, "function")
      assert.deepEqual(f.sent(read), [{ reply_id: "one" }])
      assert.equal(f.queue().replies[0].receipt.state, "sent")
    } finally { release(); await flush() }
    assert.equal(f.sent(read).length, 1)
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

test("Check status can reconcile enrollment while the hourly inbox is loading", () => windowTest(async f => {
  const hourly = await hourlyTick(f)
  await f.press("tab", "Outreach")
  assert.equal((await stageSam(f)).value.staged, 1)
  await f.press("batch")
  await f.press("confirm")
  const { row_id, invitation_note, first_message, profile_url } = f.queue().cards[0]
  const read = "smore_list_linkedin_campaign_recipients"
  const eligibilityReads = f.sent(read).length
  assert.equal(eligibilityReads, 1)
  const list = "smore_list_linkedin_conversations"
  const previous = f.responses[list]
  let release!: () => void
  f.responses[list] = () => new Promise(resolve => { release = () => resolve(previous({})) })
  const check = hourly()
  await flush()
  try {
    assert.equal(f.sent(read).length - eligibilityReads, 1)
    assert.equal(f.queue().cards[0].state, "checking")
    f.responses[read] = () => ({ items: [{ row_id, invitation_note, first_message, person: { linkedin_url: profile_url },
      batch_enrollment_id: "enrollment", batch_id: "batch", state: "invite_sent" }] })
    await f.press("check")
    assert.equal(f.sent(read).length - eligibilityReads, 2)
    assert.equal(f.queue().cards[0].state, "enrolled")
  } finally { release(); await check }
  assert.equal(f.sent("smore_append_linkedin_campaign").length, 1)
}))

for (const change of ["an active poll", "a different member", "a different connection", "a newer member change"]) {
  test(`Check delivery with ${change} skips another receipt request`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const submit = "smore_submit_linkedin_message"
    const read = "smore_get_linkedin_reply"
    const ack = { reply_id: "one", run_id: "approved" }
    const status = { ...ack, conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming" }
    f.responses[submit] = () => ack
    f.responses[read] = () => ({ ...status, delivery: "queued" })
    await reviewSam(f)
    await f.press("confirm")
    let release!: () => void
    f.responses[read] = () => new Promise(resolve => { release = () => resolve({ ...status, delivery: "sent" }) })
    const list = "smore_list_linkedin_connections"
    const sender = { ...f.sender }
    if (change === "a different connection") sender.connection_id = "replacement"
    else sender.member_urn = "urn:li:fsd_profile:replacement"
    let resume!: () => void
    if (change === "an active poll") await hourly()
    else if (change === "a newer member change") {
      f.responses[list] = () => new Promise(resolve => { resume = () => resolve({ connections: [f.sender] }) })
    } else f.responses[list] = () => ({ connections: [sender] })
    const calls = f.sent(read).length
    try {
      await f.press("check")
      if (change === "a newer member change") {
        f.responses[list] = () => ({ connections: [sender] })
        assert.ok((await f.turn(list)).ok)
        resume()
        await flush()
      }
      assert.equal(f.sent(read).length, calls)
      assert.equal(f.queue().replies[0].receipt.state, "queued")
    } finally { release?.(); await flush() }
    assert.equal(f.queue().replies[0].receipt.state, change === "an active poll" ? "sent" : "queued")
    assert.equal(f.sent(submit).length, 1)
  }))
}

test("overlapping refreshes share a pending enrollment check and release it after a timeout", () => windowTest(async f => {
  await f.press("tab", "Outreach")
  const tool = "smore_list_linkedin_campaign_recipients"
  assert.equal((await stageSam(f)).value.staged, 1)
  const eligibilityReads = f.sent(tool).length
  assert.equal(eligibilityReads, 1)
  await f.press("batch")
  await f.press("confirm")
  assert.equal(f.queue().cards[0].state, "checking")
  let release!: () => void
  const slow = new Promise<void>(resolve => { release = resolve })
  f.responses[tool] = async () => { await slow; throw new Error("Offline") }
  try {
    await f.press("tick")
    await f.press("tick")
    assert.equal(f.sent(tool).length - eligibilityReads, 1)
  } finally { release(); await flush() }
  assert.equal(f.queue().cards[0].state, "checking")
  await f.press("tick")
  assert.equal(f.sent(tool).length - eligibilityReads, 2)
  assert.equal(f.sent("smore_append_linkedin_campaign").length, 1)
}))

test("an hourly refresh shares the first receipt read after explicit reply approval", () => windowTest(async f => {
  const tool = "smore_get_linkedin_reply"
  const hourly = await hourlyTick(f)
  const inbox = f.responses.smore_list_linkedin_conversations
  let resume!: () => void
  f.responses.smore_list_linkedin_conversations = () => new Promise(resolve => { resume = () => resolve(inbox({})) })
  const check = hourly()
  await flush()
  f.responses.smore_list_linkedin_conversations = inbox
  const ack = { reply_id: "one", run_id: "approved" }
  f.responses.smore_submit_linkedin_message = () => ack
  let release!: () => void
  const slow = new Promise<void>(resolve => { release = resolve })
  f.responses[tool] = async () => {
    await slow
    return { ...ack, conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming", delivery: "sent" }
  }
  try {
    await reviewSam(f)
    await f.press("confirm")
    assert.equal(f.sent(tool).length, 1)
    resume()
    await check
    await flush()
    assert.equal(f.sent(tool).length, 1)
  } finally { release(); await flush() }
  assert.equal(f.queue().replies[0].receipt.state, "sent")
  assert.equal(f.sent("smore_submit_linkedin_message").length, 1)
}))

test("reconnect and a healthy receipt do not wait for four slow delivery checks", () => windowTest(async f => {
  const tool = "smore_get_linkedin_reply"
  const replies = ["one", "two", "three", "four", "healthy"].map(key => ({
    key, args: { connection_id: f.sender.connection_id, conversation_urn: `conversation:${key}`, expected_inbound_urn: key, body: "Monday works." },
    receipt: { state: "queued" as const, receiptId: key, runId: `run:${key}` },
  }))
  writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), replies } } }))
  let release!: () => void
  const slow = new Promise<void>(resolve => { release = resolve })
  f.responses[tool] = async ({ reply_id }) => {
    if (reply_id !== "healthy") { await slow; throw new Error("Offline") }
    return { reply_id, run_id: `run:${reply_id}`, conversation_urn: `conversation:${reply_id}`, expected_inbound_urn: reply_id, delivery: "sent" }
  }
  f.peer().disconnect()
  await flush()
  const id = f.start()
  await flush()
  try {
    assert.ok(JSON.parse(f.peer().take(id) ?? "null")?.ok)
    assert.equal(f.queue().replies[4].receipt.state, "sent")
    assert.ok((await f.turn("smore_list_linkedin_people")).ok)
    await f.press("tab", "Outreach")
    await f.press("tick")
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
    assert.equal(f.control("reply:input").editor!.Text(), "")
    assert.equal(f.sent(tool).length, 5)
  } finally { release(); await flush() }
  assert.deepEqual(f.queue().replies.slice(0, 4), replies.slice(0, 4))
  assert.match(f.words(), /Can’t reach S’more/)
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
}))

test("four simulated receipt timeouts cannot exhaust the discovery deadline", () => windowTest(async f => {
  const replies = ["one", "two", "three", "four"].map(key => ({
    key, args: { connection_id: f.sender.connection_id, conversation_urn: key, expected_inbound_urn: key, body: "Waiting" },
    receipt: { state: "queued", receiptId: key, runId: `run:${key}` },
  }))
  writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), replies } } }))
  const now = Date.now
  let elapsed = 0
  Date.now = () => now() + elapsed
  f.responses.smore_get_linkedin_reply = () => { elapsed += 30000; throw new Error("Timeout") }
  try {
    f.peer().disconnect()
    await flush()
    assert.ok((await f.turn()).ok)
    assert.equal(elapsed, 120000)
    assert.deepEqual(f.queue().replies, replies)
    assert.ok((await f.turn("smore_list_linkedin_people")).ok)
  } finally { Date.now = now }
}))

test("one unavailable receipt leaves its lock intact while later conversations settle independently", () => windowTest(async f => {
  const tool = "smore_get_linkedin_reply"
  const replies = ["first", "second"].map(key => ({
    key, args: { connection_id: f.sender.connection_id, conversation_urn: `conversation:${key}`, expected_inbound_urn: key, body: "Monday works." },
    receipt: { state: "queued" as const, receiptId: key, runId: `run:${key}` },
  }))
  writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: { ...blank(), replies } } }))
  let unavailable = true
  f.responses[tool] = ({ reply_id }) => {
    if (reply_id === "first" && unavailable) throw new Error("Offline")
    return { reply_id, run_id: `run:${reply_id}`, conversation_urn: `conversation:${reply_id}`, expected_inbound_urn: reply_id, delivery: "sent" }
  }
  f.peer().disconnect()
  await flush()
  assert.equal((await f.turn()).ok, true)
  assert.deepEqual(f.sent(tool).map(r => r.reply_id), ["first", "second"])
  assert.deepEqual(f.queue().replies[0], replies[0])
  assert.equal(f.queue().replies[1].receipt.state, "sent")
  unavailable = false
  await f.press("tab", "Outreach")
  await f.press("tick")
  assert.deepEqual(f.sent(tool).map(r => r.reply_id), ["first", "second", "first"])
  assert.ok(f.queue().replies.every(r => r.receipt.state === "sent"))
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
}))

async function changedThread(f: Desktop, code: string, followUp = false) {
  const tool = "smore_submit_linkedin_message"
  if (followUp) {
    const row = (f.responses.smore_list_linkedin_conversations({}) as { items: { last_message: object }[] }).items[0]
    const last = { ...row.last_message, direction: "outbound", sender_urn: f.sender.member_urn, urn: "outgoing" }
    f.responses.smore_list_linkedin_conversations = () => ({ items: [{ ...row, last_message: last }] })
    f.responses.smore_get_linkedin_conversation = () => ({ items: [last], inbox_complete: true })
  }
  f.refusals.set(tool, code)
  await reviewSam(f)
  const confirm = f.control("confirm")
  await f.press("confirm")
  f.refusals.delete(tool)
  confirm.onPress!()
  await flush()
  if (f.tree().some(w => w.key === "reply" && !w.disabled)) {
    await f.press("reply")
    if (f.tree().some(w => w.key === "confirm")) await f.press("confirm")
  }
  assert.equal(f.sent(tool).length, 1)
  assert.equal(f.sent(tool)[0].expected_inbound_urn, followUp ? "" : "incoming")
  assert.equal(f.sent(tool)[0].anchor_message_urn, followUp ? "outgoing" : undefined)
  assert.equal(f.queue().replies[0].receipt.state, "blocked")
  assert.ok(!f.tree().some(w => w.key === "reply:input"))
  f.refusals.set("smore_get_linkedin_conversation", "rate_limited")
  await f.press("refresh")
  assert.ok(!f.tree().some(w => w.key === "reply" && !w.disabled))
  f.refusals.delete("smore_get_linkedin_conversation")
  await f.press("refresh")
  assert.equal(f.sent("smore_get_linkedin_conversation").length, 3)
  assert.equal(f.control("reply:input").editor!.Text(), "")
  f.control("reply:input").editor!.SetText("I can do Tuesday.")
  await f.press("reply")
  assert.equal(f.sent(tool).length, 1)
  await f.press("confirm")
  assert.equal(f.sent(tool).length, 2)
  assert.equal(f.sent(tool)[1].body, "I can do Tuesday.")
}

test("a conversation_changed refusal invalidates the old draft even if the summary has not changed",
  () => windowTest(f => changedThread(f, "conversation_changed")))
test("a reply refused with activity_conflict requires a fresh thread and a new draft",
  () => windowTest(f => changedThread(f, "activity_conflict")))
test("a follow-up refused with activity_conflict requires a fresh thread and a new draft",
  () => windowTest(f => changedThread(f, "activity_conflict", true)))

test("a conflict during the inbox read preserves the unsent draft and creates no lock", () => windowTest(async f => {
  await reviewSam(f)
  f.refusals.set("smore_list_linkedin_conversations", "activity_conflict")
  await f.press("confirm")
  assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  assert.equal(existsSync(f.path("queue")), false)
  assert.equal(f.control("reply:input").editor!.Text(), "Monday works.")
}))

test("a conversation_changed refusal allows a new review after rebind and refresh", () => windowTest(async f => {
  const tool = "smore_submit_linkedin_message"
  f.route(false)
  f.refusals.set(tool, "conversation_changed")
  await reviewSam(f)
  await f.press("confirm")
  assert.equal(f.queue().replies[0].receipt.state, "blocked")
  assert.match(f.words(), /conversation changed/)
  f.refusals.delete(tool)
  f.peer().disconnect()
  await flush()
  assert.equal((await f.turn()).ok, true)
  await f.press("tab", "Inbox")
  await f.press("refresh")
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  assert.equal(f.control("reply:input").editor!.Text(), "")
  f.control("reply:input").editor!.SetText("Monday still works.")
  await f.press("reply")
  assert.equal(f.sent(tool).length, 1)
  await f.press("confirm")
  assert.equal(f.sent(tool).length, 2)
  assert.notEqual(f.sent(tool)[0].idempotency_key, f.sent(tool)[1].idempotency_key)
  assert.deepEqual(f.queue().replies.map(r => r.receipt.state), ["checking", "blocked"])
}))

async function targetingChange(f: Desktop) {
  const tool = "ollie_save_icp"
  const first = { connection_id: f.sender.connection_id, icp: "Designers", signals: ["hiring"], sequence_preferences: "Short" }
  const other = { ...f.sender, connection_id: "another", member_urn: "urn:li:fsd_profile:another" }
  f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender, other] })
  f.responses.smore_get_linkedin_activity_policy = ({ connection_id }) => ({ ...f.policy, connection_id,
    sender_urn: connection_id === other.connection_id ? other.member_urn : f.sender.member_urn })
  f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
  assert.ok((await f.turn(tool, first)).value.saved)
  return { tool, other, next: { ...first, connection_id: other.connection_id, icp: "Engineers" } }
}

for (const lost of [false, true]) {
  test(`a ${lost ? "lost" : "late"} save acknowledgement after relay expiry reconciles the committed sender`, () => windowTest(async f => {
    const { tool, other, next } = await targetingChange(f)
    await f.press("tab", "Settings")
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    const now = Date.now
    let elapsed = 0, checks = 0
    let expire!: () => void
    Object.assign(task, { delay: (seconds: number, fn: () => void) => {
      if (seconds === 120) expire = fn
      return { cancel() {} }
    } })
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const req = JSON.parse(spec.stdin!)
      const result = await run(spec)
      if (req.verify) checks++
      if (req.updates?.length === 2) {
        assert.ok(result.ok)
        elapsed = 121000
        expire()
        if (lost) throw new Error("Lost response")
      }
      return result
    } })
    Date.now = () => now() + elapsed
    try {
      const id = f.start(tool, next)
      await flush()
      assert.equal(f.peer().take(id), null)
    } finally { Date.now = now; Object.assign(service, { RunAsync: run }) }
    assert.equal(elapsed, 121000)
    assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, other.connection_id)
    assert.ok(f.words().includes(other.member_urn))
    assert.equal(checks, 1)
    await f.press("cadence")
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, other.connection_id)
    assert.ok((await f.turn(tool, next)).value.saved)
  }))
}

async function hourlyTick(f: Desktop) {
  let hourly!: () => Promise<void>
  Object.assign(task, { delay: (seconds: number, fn: () => Promise<void>) => {
    if (seconds === 3600) hourly = fn
    return { cancel() {} }
  } })
  await f.press("tab", "Settings")
  await f.press("cadence")
  return hourly
}

for (const stale of [false, true]) {
  test(`manual sender choice with ${stale ? "stale" : "current"} settings only displays a committed selection`, () => windowTest(async f => {
    const { other } = await targetingChange(f)
    await f.press("tab", "Settings")
    if (stale) writeFileSync(f.path("settings"), read(f.path("settings")) + "\n")
    await f.press("sender", other.connection_id)
    const expected = stale ? f.sender : other
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, expected.connection_id)
    assert.ok(f.words().includes(expected.member_urn))
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Settings")
    assert.ok(f.words().includes(expected.member_urn))
  }))
}

test("manual sender choice refreshes policy and inbox independently of an older hourly read", () => windowTest(async f => {
  const { other } = await targetingChange(f)
  const hourly = await hourlyTick(f)
  const tool = "smore_list_linkedin_connections"
  const prior = f.responses[tool]
  let release!: () => void
  f.responses[tool] = () => new Promise(resolve => { release = () => resolve(prior({})) })
  const check = hourly()
  await flush()
  f.responses[tool] = prior
  await f.press("sender", other.connection_id)
  release()
  await check
  assert.ok(f.words().includes(other.member_urn))
  assert.equal(f.sent("smore_get_linkedin_activity_policy").filter(r => r.connection_id === other.connection_id).length, 1)
  assert.equal(f.sent("smore_list_linkedin_conversations").filter(r => r.sender_urn === other.member_urn).length, 1)
  assert.match(f.words(), /Europe\/London/)
}))

for (const result of ["empty", "disconnected", "different connection", "same"]) for (const newer of [false, true]) {
  test(`hourly listing with ${result}, newer chat=${newer}`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const list = "smore_list_linkedin_connections"
    const pause = gate()
    const sender = { ...f.sender }
    if (result === "disconnected") sender.status = "disconnected"
    if (result === "different connection") sender.connection_id = "other"
    const reads = f.sent("smore_list_linkedin_conversations").length
    let held = false
    f.responses[list] = async () => {
      held = true
      await pause.wait
      return { connections: result === "empty" ? [] : [sender], connect_url: "https://app.makesmores.com/app/stale" }
    }
    const pending = hourly()
    try {
      await flush()
      assert.ok(held)
      if (newer) {
        f.sender.confirmed_linkedin_sends_count = 103
        await observeSender(f, "same")
      }
    } finally { pause.release(); await pending }
    const connected = newer || result === "same"
    assert.equal(f.words().includes(f.sender.member_urn), connected)
    assert.equal(f.badges.at(-1), connected ? 1 : 0)
    assert.equal(f.sent("smore_list_linkedin_conversations").length, reads + Number(!newer && result === "same"))
    if (newer) assert.match(f.words(), /103 \/ 100 confirmed sends/)
    await f.press("tab", "Inbox")
    assert.equal(f.words().includes("Sam Lee"), connected)
  }))
}

const inboxChanges = ["same", "member", "connection", "disconnected", "duplicate", "restored"]
for (const page of ["first", "last"]) for (const change of inboxChanges) {
  test(`hourly inbox after ${change} during the ${page} page`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const list = "smore_list_linkedin_conversations"
    const original = f.responses[list]
    f.responses[list] = () => ({ items: [] })
    await f.press("tab", "Inbox")
    await f.press("refresh")
    assert.equal(f.badges.at(-1), 0)
    const pause = gate()
    let held = false
    const count = f.sent(list).length
    f.responses[list] = async args => {
      if (!!args.cursor === (page === "last")) {
        held = true
        await pause.wait
      }
      return args.cursor ? original(args) : { items: [], next_cursor: "another-page" }
    }
    const pending = hourly()
    try {
      await flush()
      assert.ok(held)
      await observeSender(f, change)
    } finally { pause.release(); await pending }
    assert.equal(f.badges.at(-1), Number(change === "same"))
    assert.equal(f.words().includes("Sam Lee"), change === "same")
    assert.equal(f.sent(list).length - count, page === "first" && change !== "same" ? 1 : 2)
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

for (const stage of ["refresh", "fallback", "sync", "mark"]) for (const change of inboxChanges) {
  test(`inbox dispatch for ${stage} after ${change}`, () => windowTest(async f => {
    const refresh = "smore_refresh_linkedin_inbox"
    const sync = "smore_sync_linkedin_activity"
    const mark = "smore_mark_linkedin_conversation"
    const tool = stage === "mark" ? mark : stage === "refresh" ? refresh : sync
    for (const name of [refresh, sync]) f.tools.push({ name, inputSchema: { type: "object" } })
    f.responses[refresh] = () => ({ state: "queued" })
    f.responses[sync] = () => ({ run_id: "sync-run" })
    await reopenPeer(f)
    await f.press("tab", "Inbox")
    if (stage === "mark") await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
    const pause = gate()
    const http = f.ctx.GetService("Http")
    const fetch = http.FetchAsync
    if (stage === "fallback" || stage === "sync") f.refusals.set(refresh, "insufficient_scope")
    let held = false
    if (stage === "fallback") Object.assign(http, { async FetchAsync(req: HttpRequest) {
      if (req.json?.params.name === refresh) {
        held = true
        await pause.wait
      }
      return fetch(req)
    } })
    const auth = stage === "fallback" ? undefined : renewOn(f, tool, async () => { held = true; await pause.wait })
    const reads = f.sent("smore_list_linkedin_conversations").length
    try {
      await f.press(stage === "mark" ? "mark:done" : "refresh")
      assert.ok(held)
      assert.deepEqual(f.sent(tool), [])
      await observeSender(f, change)
    } finally { pause.release(); await flush() }
    const allowed = change === "same"
    assert.equal(f.sent(tool).length, Number(allowed))
    assert.equal(f.sent("smore_list_linkedin_conversations").length - reads, Number(allowed && stage !== "mark"))
    if (auth) {
      assert.equal(auth.renewals(), 1)
      assert.equal(auth.attempts.length, allowed ? 2 : 1)
      if (allowed) assert.deepEqual(auth.attempts[1].json, auth.attempts[0].json)
    }
    if (stage === "fallback" || stage === "sync") assert.deepEqual(f.sent(refresh), [{ connection_id: f.sender.connection_id }])
    if (allowed && stage !== "mark") assert.deepEqual(f.sent(tool), [{ connection_id: f.sender.connection_id }])
    if (stage === "mark") assert.equal(f.badges.at(-1), allowed ? 0 : 1)
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

for (const action of ["list", "thread", "open"]) for (const change of ["same", "member", "disconnected", "restored"]) {
  test(`inbox page dispatch on ${action} with ${change}`, () => windowTest(async f => {
    await f.press("tab", "Inbox")
    const row = JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""])
    if (action !== "open") await f.press(row)
    const tool = action === "list" ? "smore_list_linkedin_conversations" : "smore_get_linkedin_conversation"
    const prior = f.responses[tool]
    const before = f.sent(tool).length
    const pause = gate()
    let held = false
    f.responses[tool] = async args => {
      if (args.cursor) return prior(args)
      held = true
      await pause.wait
      return { items: [], next_cursor: "another" }
    }
    try {
      await f.press(action === "open" ? row : "refresh")
      assert.equal(held, true)
      await observeSender(f, change)
    } finally { pause.release(); await flush() }
    assert.equal(f.sent(tool).length - before, change === "same" ? 2 : 1)
    assert.equal(f.tree().some(w => w.key === "reply:input"), change === "same")
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

for (const stage of ["reply", "targeting"]) for (const at of ["page", "renewal"]) {
  for (const change of ["same", "member", "disconnected", "restored"]) {
    test(`inbox page dispatch during ${stage} ${at} with ${change}`, () => windowTest(async f => {
      if (stage === "reply") await reviewSam(f)
      const tool = "smore_list_linkedin_conversations"
      const prior = f.responses[tool]
      const count = f.sent(tool).length
      const pause = gate()
      let held = false
      const hold = async () => { held = true; await pause.wait }
      const renewal = at === "renewal" ? renewOn(f, tool, hold) : undefined
      if (at === "page") f.responses[tool] = async args => {
        if (args.cursor) return prior(args)
        await hold()
        return { items: [], next_cursor: "another" }
      }
      let id = ""
      try {
        if (stage === "reply") await f.press("confirm")
        else id = f.start("ollie_save_icp", { connection_id: f.sender.connection_id, icp: "Designers",
          signals: ["hiring"], sequence_preferences: "Short" })
        await flush()
        assert.ok(held)
        await observeSender(f, change)
      } finally { pause.release(); await flush() }
      const allowed = change === "same"
      const checks = allowed && stage === "reply" ? 2 : 1
      assert.equal(f.sent(tool).length - count, checks * (Number(at === "page") + Number(allowed)))
      if (renewal) {
        assert.equal(renewal.renewals(), 1)
        assert.equal(renewal.attempts.length, 1 + Number(allowed) * checks)
        if (allowed) assert.deepEqual(renewal.attempts[1].json, renewal.attempts[0].json)
        if (checks === 2) {
          assert.deepEqual(renewal.attempts[2].json.params, renewal.attempts[0].json.params)
          assert.notEqual(renewal.attempts[2].json.id, renewal.attempts[0].json.id)
        }
      }
      assert.equal(f.sent("smore_submit_linkedin_message").length, Number(stage === "reply" && allowed))
      if (id) {
        assert.equal(JSON.parse(f.peer().take(id)!).ok, allowed)
        assert.equal(existsSync(f.path("icp")), allowed)
      }
    }))
  }
}

for (const stage of ["refresh", "sync", "mark"]) for (const change of ["before", "renewal", "same"]) {
  test(`inbox sender check for ${stage} when accounts change silently: ${change}`, () => windowTest(async f => {
    const tool = stage === "refresh" ? "smore_refresh_linkedin_inbox" :
      stage === "sync" ? "smore_sync_linkedin_activity" : "smore_mark_linkedin_conversation"
    if (stage !== "mark") {
      f.tools.push({ name: tool, inputSchema: { type: "object" } })
      f.responses[tool] = () => ({ state: "queued", run_id: "scheduled" })
    }
    await reopenPeer(f)
    await f.press("tab", "Inbox")
    if (stage === "mark") await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
    const replace = () => { f.responses.smore_list_linkedin_connections = () => ({ connections: [{ ...f.sender, member_urn: "other" }] }) }
    const renewal = renewOn(f, tool, async () => { if (change === "renewal") replace() })
    if (change === "before") replace()
    await f.press(stage === "mark" ? "mark:done" : "refresh")
    assert.equal(renewal.attempts.length, change === "same" ? 2 : change === "renewal" ? 1 : 0)
    assert.equal(f.sent(tool).length, Number(change === "same"))
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

test("an older hourly inbox page cannot undo a manual mark or restore the badge", () => windowTest(async f => {
  const hourly = await hourlyTick(f)
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  const prior = f.responses.smore_list_linkedin_conversations
  let release!: () => void
  f.responses.smore_list_linkedin_conversations = () => new Promise(resolve => { release = () => resolve(prior({})) })
  const check = hourly()
  await flush()
  assert.equal(f.badges.at(-1), 1)
  await f.press("mark:done")
  assert.equal(f.badges.at(-1), 0)
  release()
  await check
  assert.equal(f.badges.at(-1), 0)
  await f.press("back")
  assert.match(f.words(), /No one is waiting/)
  await f.press("tab-All")
  assert.match(f.words(), /Done/)
  assert.match(f.words(), /Sam Lee/)
}))

test("reconnect during a learning opt-out reloads the committed setting", () => windowTest(async f => {
  f.sender.confirmed_linkedin_sends_count = 100
  await f.press("tab", "Settings")
  await f.press("learning")
  assert.equal(f.control("learning").checked, true)
  const service = f.ctx.GetService("Process")
  const run = service.RunAsync
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  Object.assign(service, { async RunAsync(spec: ProcessSpec) {
    if (JSON.parse(spec.stdin!).updates?.[0]?.name === "settings") await held
    return run(spec)
  } })
  try {
    await f.press("learning")
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled, true)
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
  } finally { release(); await flush() }
  assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].learningEnabled, false)
  await f.press("tab", "Settings")
  assert.equal(f.control("learning").checked, false)
  const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-after-disconnect" }
  assert.equal((await f.turn("smore_draft_linkedin_message", args)).value.state, "ready")
  assert.deepEqual(f.sent("smore_draft_linkedin_message"), [args])
}))

test("disconnect during targeting waits for the original writer before reloading the committed sender", () => windowTest(async f => {
  const { tool, other, next } = await targetingChange(f)
  const service = f.ctx.GetService("Process")
  const run = service.RunAsync
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  Object.assign(service, { async RunAsync(spec: ProcessSpec) {
    if (JSON.parse(spec.stdin!).updates?.length === 2) {
      f.peer().disconnect()
      await held
    }
    return run(spec)
  } })
  const save = f.start(tool, next)
  await flush()
  const bind = f.start()
  await flush()
  release()
  await flush()
  assert.equal(f.peer().take(save), null)
  assert.ok(JSON.parse(f.peer().take(bind) ?? "null")?.ok)
  assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
  assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, other.connection_id)
  await f.press("tab", "Settings")
  assert.ok(f.words().includes(other.member_urn))
}))

test("an older hourly sender read cannot change a newly saved targeting choice", () => windowTest(async f => {
  const { tool, other, next } = await targetingChange(f)
  let hourly!: () => Promise<void>
  Object.assign(task, { delay: (seconds: number, fn: () => Promise<void>) => {
    if (seconds === 3600) hourly = fn
    return { cancel() {} }
  } })
  await f.press("tab", "Settings")
  await f.press("cadence")
  const readAccounts = f.responses.smore_list_linkedin_connections
  let release!: () => void
  f.responses.smore_list_linkedin_connections = () => new Promise(resolve => {
    release = () => resolve(readAccounts({}))
  })
  const check = hourly()
  await flush()
  assert.equal(typeof release, "function")
  f.responses.smore_list_linkedin_connections = readAccounts
  assert.ok((await f.turn(tool, next)).value.saved)
  release()
  await check
  await f.press("cadence")
  assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, other.connection_id)
  assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
  assert.ok(f.words().includes(other.member_urn))
}))

test("an inbox page arriving after the Camp relay deadline cannot save targeting", () => windowTest(async f => {
  const { tool, next } = await targetingChange(f)
  const previous = [read(f.path("settings")), read(f.path("icp"))]
  const now = Date.now
  let elapsed = 0
  Date.now = () => now() + elapsed
  f.responses.smore_list_linkedin_conversations = ({ cursor }) => {
    if (!cursor) return { items: [], next_cursor: "slow" }
    elapsed = 121000
    return { items: [] }
  }
  try {
    assert.equal((await f.turn(tool, next)).ok, false)
    assert.equal(f.sent("smore_list_linkedin_conversations").at(-1)?.cursor, "slow")
  } finally { Date.now = now }
  assert.deepEqual([read(f.path("settings")), read(f.path("icp"))], previous)
  await f.press("tab", "Settings")
  assert.ok(f.words().includes(f.sender.member_urn))
  f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
  assert.ok((await f.turn(tool, next)).value.saved)
}))

for (const point of [1, 2, 3]) for (const exit of [false, true]) {
  test(`targeting recovers from ${exit ? "process exit" : "I/O failure"} at replacement ${point}`, () => windowTest(async f => {
    const { tool, other, next } = await targetingChange(f)
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    const inject = `
import os
replace = os.replace
calls = 0
def interrupt(*args, **kwargs):
    global calls
    calls += 1
    if calls == ${point}:
        print("interrupted", flush=True)
        ${exit ? "os._exit(23)" : "raise OSError()"}
    return replace(*args, **kwargs)
os.replace = interrupt
`
    let interrupted = false
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const args = [...spec.args!]
      args[args.length - 1] = inject + args.at(-1)
      const result = await run({ ...spec, args })
      interrupted ||= result.stdout.includes("interrupted")
      return result
    } })
    const result = await f.turn(tool, next)
    if (point === 3) assert.deepEqual(result, { ok: true, value: { saved: true } })
    else assert.equal(result.error, "activity_conflict")
    assert.ok(interrupted)
    Object.assign(service, { RunAsync: run })
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Settings")
    const icp = JSON.parse(read(f.path("icp"))).sessions[f.session]
    const saved = JSON.parse(read(f.path("settings"))).sessions[f.session]
    assert.equal(saved.channel.sender, icp.connection_id)
    assert.equal(icp.icp, point === 3 ? next.icp : "Designers")
    assert.ok(f.words().includes(point === 3 ? other.member_urn : f.sender.member_urn))
    assert.equal(JSON.parse(read(f.path("settings"))).targeting, undefined)
    assert.deepEqual(readdirSync(join(JSON.parse(f.session)[1], ".opencode")).filter(name => name.includes(".pending-")), [])
    assert.ok((await f.turn(tool, next)).value.saved)
    assert.ok(f.words().includes(other.member_urn))
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, other.connection_id)
    assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
  }))
}

test("the member folder refuses a mixed targeting read across a concurrent save", () => windowTest(async f => {
  const { tool, next } = await targetingChange(f)
  const [_, directory] = JSON.parse(f.session)
  const open = () => OllieFolder(python, directory, f.session, () => true, (v, k) => validFile(v, k, citedSignal))
  const first = open()
  const settings = JSON.parse(read(f.path("settings"))).sessions[f.session]
  assert.deepEqual(await first.read("settings", settings), settings)
  assert.ok((await f.turn(tool, next)).value.saved)
  await assert.rejects(first.read("icp", null))
  const fresh = open()
  assert.equal((await fresh.read("settings", settings)).channel.sender, next.connection_id)
  assert.deepEqual(await fresh.read("icp", null), next)
}))

test("an interrupted targeting change with an unrelated ICP version blocks use until the pair is verified", () => windowTest(async f => {
  const { next } = await targetingChange(f)
  const before = read(f.path("settings"))
  const data = JSON.parse(before)
  data.targeting = { session: f.session, before: "a".repeat(64), after: "b".repeat(64), value: data.sessions[f.session] }
  writeFileSync(f.path("settings"), JSON.stringify(data))
  await f.press("tab", "Settings")
  assert.equal((await f.turn("ollie_save_icp", next)).error, "activity_conflict")
  assert.match(f.words(), /Reload to check the latest sender/)
  await f.press("reload")
  assert.match(f.words(), /Couldn’t verify saved approvals/)
  assert.equal((await f.turn("ollie_save_icp", next)).ok, false)
  assert.equal(read(f.path("settings")), JSON.stringify(data))
  assert.equal(JSON.parse(read(f.path("icp"))).sessions[f.session].icp, "Designers")
  writeFileSync(f.path("settings"), before)
  await f.press("reload")
  assert.ok((await f.turn("ollie_save_icp", next)).value.saved)
  assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
}))

test("a targeting save that expires behind a queued write leaves both versions intact", () => windowTest(async f => {
  const { next } = await targetingChange(f)
  const [_, directory] = JSON.parse(f.session)
  const before = [read(f.path("settings")), read(f.path("icp"))]
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const process = { ...python, async RunAsync(spec: ProcessSpec) {
    if (JSON.parse(spec.stdin!).updates) await held
    return python.RunAsync(spec)
  } }
  const file = OllieFolder(process, directory, f.session, () => true, (v, k) => validFile(v, k, citedSignal))
  const settings = await file.read("settings", JSON.parse(before[0]).sessions[f.session])
  await file.read("icp", null)
  await file.read("queue", blank())
  const write = file.write("queue", blank())
  const now = Date.now
  const request = file.saveTargeting({ ...settings, channel: { ...settings.channel, sender: next.connection_id } }, next, now() + 120000)
  Date.now = () => now() + 121000
  try {
    release()
    await write
    await assert.rejects(request, /expired/)
  } finally { Date.now = now }
  assert.deepEqual([read(f.path("settings")), read(f.path("icp"))], before)
}))

for (const name of ["icp", "settings"]) {
  test(`another window changing ${name} stops a targeting save before either file changes`, () => windowTest(async f => {
    const { tool, other, next } = await targetingChange(f)
    await f.press("tab", "Settings")
    const changed = JSON.parse(read(f.path(name)))
    if (name === "icp") changed.sessions[f.session].icp = "Recruiters"
    else changed.sessions[f.session].learningThreshold = 204
    writeFileSync(f.path(name), JSON.stringify(changed))
    const target = read(f.path("icp")), settings = read(f.path("settings"))
    assert.equal((await f.turn(tool, next)).error, "activity_conflict")
    assert.equal(read(f.path("icp")), target)
    assert.equal(read(f.path("settings")), settings)
    assert.ok(f.words().includes(f.sender.member_urn))
    assert.match(f.words(), /Reload to check the latest sender/)
    await f.press("reload")
    assert.ok((await f.turn(tool, next)).value.saved)
    assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
    const saved = JSON.parse(read(f.path("settings"))).sessions[f.session]
    assert.equal(saved.channel.sender, other.connection_id)
    assert.equal(saved.learningThreshold, name === "settings" ? 204 : 100)
  }))
}

for (const readTool of ["smore_get_linkedin_activity_policy", "smore_list_linkedin_conversations"]) {
  test(`a failed ${readTool} keeps the last acknowledged targeting and sender`, () => windowTest(async f => {
    const { tool, other, next } = await targetingChange(f)
    const target = read(f.path("icp")), settings = read(f.path("settings"))
    f.refusals.set(readTool, "rate_limited")
    assert.equal((await f.turn(tool, next)).ok, false)
    assert.equal(read(f.path("icp")), target)
    assert.equal(read(f.path("settings")), settings)
    await f.press("tab", "Settings")
    assert.ok(f.words().includes(f.sender.member_urn))
    f.refusals.delete(readTool)
    assert.deepEqual(await f.turn(tool, next), { ok: true, value: { saved: true } })
    assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
    assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, other.connection_id)
    assert.ok(f.words().includes(other.member_urn))
  }))
}

for (const change of ["member", "disconnected", "same"]) for (const slow of ["first", "last"]) for (const start of ["chat", "hourly"]) {
  test(`shared renewal orders sidebar and chat by HTTP dispatch: ${change}, ${slow} delayed, ${start} first`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const list = "smore_list_linkedin_connections"
    const http = f.ctx.GetService("Http")
    const fetch = http.FetchAsync
    const renew = gate(), delay = gate()
    const attempts: HttpRequest[] = []
    let tokens = 0
    Object.assign(f.ctx.GetService("Secrets"), { SetAsync: async () => true })
    Object.assign(http, { async FetchAsync(req: HttpRequest) {
      if (req.url.endsWith("/oauth/token")) {
        tokens++
        await renew.wait
        return { status: 200, ok: true, json: { resource: f.resource, token_type: "Bearer",
          scope: blueprint.scopes.join(" "), access_token: f.access, refresh_token: f.refresh } }
      }
      if (req.json?.params.name !== list) return fetch(req)
      const attempt = attempts.push(req)
      if (attempt <= 2) return { status: 401 }
      const sender = { ...f.sender, confirmed_linkedin_sends_count: attempt }
      if (attempt === 4 && change === "member") sender.member_urn += "-new"
      if (attempt === 4 && change === "disconnected") sender.status = "disconnected"
      if (attempt === (slow === "first" ? 3 : 4)) await delay.wait
      return { status: 200, ok: true, json: { jsonrpc: "2.0", id: req.json.id, result: { structuredContent: { connections: [sender] } } } }
    } })
    const early = start === "chat" ? f.start(list) : hourly()
    await flush()
    const request = typeof early === "string" ? early : f.start(list)
    const refresh = typeof early === "string" ? hourly() : early
    try {
      await flush()
      assert.equal(attempts.length, 2)
      assert.equal(tokens, 1)
      renew.release()
      await flush()
      assert.equal(attempts.length, 4)
      assert.deepEqual(attempts.slice(2).map(a => a.json.id).sort(), attempts.slice(0, 2).map(a => a.json.id).sort())
    } finally { renew.release(); delay.release(); await refresh; await flush() }
    const listing = JSON.parse(f.peer().take(request)!)
    assert.ok(listing.ok)
    const chatLast = attempts[3].json === attempts[start === "chat" ? 0 : 1].json
    assert.equal(attempts[chatLast ? 2 : 3].json, attempts[start === "chat" ? 1 : 0].json)
    assert.equal(listing.value.connections[0].confirmed_linkedin_sends_count, chatLast ? 4 : 3)
    const draft = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hi Sam", idempotency_key: "renewal-order" }
    await f.press("tab", "Settings")
    const replacement = change === "member" && !chatLast
    assert.equal(f.words().includes(f.sender.member_urn + "-new"), replacement)
    const result = await f.turn(draft, args)
    if (change === "same" || replacement) {
      assert.match(f.words(), /4 \/ 100 confirmed sends/)
      assert.equal(result.ok, true)
      assert.deepEqual(f.sent(draft), [args])
    } else {
      assert.equal(result.error, "connection_required")
      assert.deepEqual(f.sent(draft), [])
    }
  }))
}

for (const action of ["reply", "enrollment", "sequence"]) for (const timing of ["lock", "lost lock", "renewal"]) {
  test(`disconnect before ${action} dispatch can be reviewed again: ${timing}`, () => windowTest(async f => {
    const tool = await reviewAction(f, action)
    const before = existsSync(f.path("queue")) ? f.queue() : blank()
    const pause = gate()
    let held = false
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    if (timing === "renewal") renewOn(f, tool, async () => { held = true; await pause.wait })
    else Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const answer = await run(spec)
      if (!held && JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") {
        held = true
        await pause.wait
        if (timing === "lost lock") throw new Error("Missing acknowledgement")
      }
      return answer
    } })
    try {
      await f.press("confirm")
      assert.ok(held)
      assert.match(JSON.stringify(f.queue()), /checking/)
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
    } finally { pause.release(); await flush() }
    assert.deepEqual(f.sent(tool), [])
    assert.deepEqual(f.queue(), before)
    if (action === "reply") await reviewSam(f)
    else {
      await f.press("tab", "Outreach")
      await f.press(action === "sequence" ? "sequence:8" : "batch")
    }
    await f.press("cancel")
    assert.deepEqual(f.sent(tool), [])
  }))
}

for (const action of ["reply", "enrollment", "sequence"]) for (const timing of ["first", "renewed"]) {
  for (const outcome of ["accepted", "credits_required", "send_unknown", "offline"]) {
    test(`disconnect during ${timing} ${action} HTTP response: ${outcome}`, () => windowTest(async f => {
      const tool = await reviewAction(f, action)
      const pause = gate()
      const http = f.ctx.GetService("Http")
      const fetch = http.FetchAsync
      let held = 0
      Object.assign(http, { async FetchAsync(req: HttpRequest) {
        if (req.json?.params.name === tool) {
          held++
          await pause.wait
          if (outcome === "offline") throw new Error("Missing response")
        }
        return fetch(req)
      } })
      if (timing === "renewed") renewOn(f, tool, async () => {})
      const receipt = { reply_id: "one", run_id: "approved" }
      if (outcome !== "accepted") f.refusals.set(tool, outcome)
      else if (action === "reply") {
        f.responses[tool] = () => receipt
        f.responses.smore_get_linkedin_reply = () => ({ ...receipt, delivery: "sent",
          conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming" })
      } else if (action === "enrollment") {
        f.responses[tool] = () => ({ campaign_id: "campaign", revision: 5, batch_id: "batch", batch_enrollment_id: "added",
          added_row_ids: [f.queue().cards[0].row_id], already_present_row_ids: [], conflicting_row_ids: [], blocked_row_ids: [] })
      }
      try {
        await f.press("confirm")
        assert.ok(held)
        assert.match(JSON.stringify(f.queue()), /checking/)
        f.peer().disconnect()
        assert.ok((await f.turn()).ok)
      } finally { pause.release(); await flush() }
      const saved = f.queue()
      const expected = outcome === "credits_required" ? "blocked" : outcome !== "accepted" ? "checking" :
        action === "reply" ? "sent" : action === "enrollment" ? "enrolled" : "applied"
      const item = saved.replies[0]?.receipt ?? saved.cards[0] ?? saved.activations[0]
      assert.equal(item.state, expected)
      if (expected === "blocked") assert.match(item.detail!, /credit/)
      if (expected === "sent") assert.deepEqual(item, { state: "sent", receiptId: "one", runId: "approved" })
      if (action === "reply" && expected === "checking") {
        await f.press("tab", "Inbox")
        await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
        assert.ok(!f.tree().some(w => w.key === "reply:input"))
      }
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
      assert.equal(held, 1)
      assert.equal(f.sent(tool).length, outcome === "offline" ? 0 : 1)
      const after = f.queue()
      assert.equal((after.replies[0]?.receipt ?? after.cards[0] ?? after.activations[0]).state, expected)
    }))
  }
}

for (const action of ["refresh", "thread", "mark", "open"]) for (const change of ["member", "same"]) {
  test(`manual ${action} overlaps hourly sender change: ${change}`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    await f.press("tab", "Inbox")
    const key = JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""])
    if (action !== "open") await f.press(key)
    const tool = action === "refresh" ? "smore_list_linkedin_conversations" :
      action === "mark" ? "smore_mark_linkedin_conversation" : "smore_get_linkedin_conversation"
    const original = f.responses[tool]
    let held = false
    const pause = gate()
    f.responses[tool] = async args => {
      const answer = original(args)
      held = true
      await pause.wait
      return answer
    }
    try {
      await f.press(action === "mark" ? "mark:done" : action === "open" ? key : "refresh")
      assert.ok(held)
      f.responses[tool] = original
      if (change === "member") {
        const sender = { ...f.sender, member_urn: f.sender.member_urn + "-new" }
        f.responses.smore_list_linkedin_connections = () => ({ connections: [sender] })
        f.responses.smore_get_linkedin_activity_policy = () => ({ ...f.policy, sender_urn: sender.member_urn })
        f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
      }
      await hourly()
    } finally { pause.release(); await flush() }
    assert.equal(f.words().includes("Sam Lee"), change === "same")
    assert.equal(f.tree().some(w => w.key === "reply:input"), change === "same")
    if (change === "member") assert.equal(f.badges.at(-1), 0)
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

for (const prior of ["refused", "none"]) for (const newer of [false, true]) {
  test(`late sequence preview with ${prior} and newer review=${newer}`, () => windowTest(async f => {
    const stage = "ollie_stage_sequence"
    const preview = "smore_preview_linkedin_template"
    const account_id = f.sender.connection_id
    const args = { connection_id: account_id, defaults_revision: 8 }
    const apply = "smore_apply_linkedin_automation"
    assert.ok((await f.turn(preview, { name: "after_accept", person_id: f.person_id })).ok)
    if (prior === "refused") {
      assert.ok((await f.turn(stage, args)).ok)
      f.responses[apply] = () => ({ defaults_revision: 8, results: [{ account_id, sender_urn: f.sender.member_urn, result: "conflict" }] })
      await f.press("tab", "Outreach")
      await f.press("sequence:8")
      await f.press("confirm")
      assert.equal(f.queue().activations[0].restage, true)
    }
    const pause = gate()
    let held = false
    const original = f.responses[preview]
    f.responses[preview] = async input => {
      if (input.text && !held) { held = true; await pause.wait }
      return original(input)
    }
    const request = f.start(stage, args)
    let latest = ""
    try {
      await flush()
      assert.ok(held)
      if (newer) {
        f.defaults.revision++
        assert.ok((await f.turn(stage, { ...args, defaults_revision: 9 })).ok)
        latest = read(f.path("queue"))
      }
    } finally { pause.release(); await flush() }
    const answer = JSON.parse(f.peer().take(request)!)
    assert.equal(answer.ok, !newer)
    if (newer) {
      assert.equal(answer.error, "revision_conflict")
      assert.equal(read(f.path("queue")), latest)
    }
    assert.deepEqual(f.queue().activations.filter(a => a.state === "new").map(a => a.revision), [newer ? 9 : 8])
    assert.equal(f.sent(apply).length, prior === "refused" ? 1 : 0)
  }))
}

for (const edit of ["threshold", "workspace", "same"]) for (const disconnect of [true, false]) {
  test(`queued opt-out and another settings write: ${edit}, disconnect=${disconnect}`, () => windowTest(async f => {
    const { polling, saving, held } = await olderReceipt(f)
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tab", "Settings")
    await f.press("learning")
    const path = f.path("settings")
    const readSettings = () => JSON.parse(read(path))
    const expected = readSettings()
    assert.equal(expected.sessions[f.session].learningEnabled, true)
    try {
      polling.release()
      await flush()
      assert.ok(held())
      await f.press("learning")
      if (edit === "threshold") expected.sessions[f.session].learningThreshold = 3
      if (edit === "workspace") expected.sessions.other = { ...expected.sessions[f.session], microphone: "other" }
      writeFileSync(path, JSON.stringify(expected))
      if (disconnect) {
        f.peer().disconnect()
        assert.ok((await f.turn()).ok)
      }
    } finally { saving.release(); await flush() }
    expected.sessions[f.session].learningEnabled = false
    assert.deepEqual(readSettings(), expected)
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Settings")
    assert.equal(f.control("learning").checked, false)
    if (edit === "threshold") assert.match(f.words(), /100 \/ 3 confirmed sends/)
    const draft = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "edited-settings" }
    assert.ok((await f.turn(draft, args)).ok)
    assert.deepEqual(f.sent(draft), [args])
    assert.deepEqual(readSettings(), expected)
    if (edit === "workspace") {
      delete expected.sessions.other
      writeFileSync(path, JSON.stringify(expected))
    }
  }))
}

for (const outcome of ["committed", "lost", "failed"]) {
  test(`in-flight opt-out and an intervening threshold change on reconnect: ${outcome}`, () => windowTest(async f => {
    f.sender.confirmed_linkedin_sends_count = 100
    await f.press("tab", "Settings")
    await f.press("learning")
    const path = f.path("settings")
    const load = () => JSON.parse(read(path))
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    const pause = gate()
    let held = false
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      if (held || JSON.parse(spec.stdin!).updates?.[0]?.name !== "settings") return run(spec)
      held = true
      await pause.wait
      if (outcome === "failed") throw new Error("Disk unavailable")
      const saved = await run(spec)
      if (outcome === "lost") throw new Error("Missing acknowledgement")
      return saved
    } })
    try {
      await f.press("learning")
      assert.ok(held)
      const file = load()
      assert.equal(file.sessions[f.session].learningEnabled, true)
      file.sessions[f.session].learningThreshold = 17
      writeFileSync(path, JSON.stringify(file))
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
    } finally { pause.release(); await flush() }
    if (outcome === "failed") assert.match(f.words(), /Couldn’t save your opt-out/)
    const saved = load().sessions[f.session]
    assert.equal(saved.learningThreshold, 17)
    assert.equal(saved.learningEnabled, outcome === "failed")
    await f.press("tab", "Settings")
    assert.equal(f.control("learning").checked, false)
    const draft = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "preferences" }
    assert.ok((await f.turn(draft, args)).ok)
    assert.deepEqual(f.sent(draft), [args])
  }))
}

for (const action of ["reply", "enrollment", "sequence"]) for (const outcome of ["committed", "stale", "changed", "failed"]) {
  test(`${action} approval with a lost lock acknowledgement: ${outcome}`, () => windowTest(async f => {
    const tool = await reviewAction(f, action)
    const file = f.path("queue")
    const previous = existsSync(file) ? f.queue() : blank()
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    let saves = 0, competing = ""
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const update = JSON.parse(spec.stdin!).updates?.[0]
      if (update?.name !== "queue" || ++saves > 1) return run(spec)
      if (outcome === "failed") throw new Error("Write failed")
      if (outcome === "stale") {
        competing = update.write
        writeFileSync(file, competing)
        return run(spec)
      }
      assert.ok((await run(spec)).ok)
      if (outcome === "changed") {
        competing = read(file) + "\n"
        writeFileSync(file, competing)
      }
      throw new Error("Missing acknowledgement")
    } })
    await f.press("confirm")
    assert.deepEqual(f.sent(tool), [])
    assert.equal(saves, outcome === "committed" ? 2 : 1)
    if (competing) {
      assert.equal(read(file), competing)
      assert.match(competing, /checking/)
    } else assert.deepEqual(existsSync(file) ? f.queue() : blank(), previous)
  }))
}

for (const delivery of ["sent", "cancelled", "failed", "send_unknown", "mismatched", "offline"]) {
  test(`receipt check across disconnect settles the original reply only: ${delivery}`, () => windowTest(async f => {
    const submit = "smore_submit_linkedin_message"
    const lookup = "smore_get_linkedin_reply"
    const receipt = { reply_id: "one", run_id: "approved" }
    const pause = gate()
    f.responses[submit] = () => receipt
    f.responses[lookup] = async () => {
      await pause.wait
      if (delivery === "offline") throw new Error("Offline")
      return { ...receipt, delivery: delivery === "mismatched" ? "sent" : delivery,
        conversation_urn: delivery === "mismatched" ? "other" : "urn:li:conversation:sam", expected_inbound_urn: "incoming" }
    }
    await reviewSam(f)
    try {
      await f.press("confirm")
      assert.deepEqual(f.sent(lookup), [{ reply_id: "one" }])
      assert.equal(f.queue().replies[0].receipt.state, "queued")
      f.peer().disconnect()
      await flush()
    } finally { pause.release(); await flush() }
    const expected = delivery === "offline" ? "queued" : delivery === "sent" ? "sent" :
      delivery === "failed" || delivery === "cancelled" ? "blocked" : "checking"
    const saved = f.queue().replies[0]
    assert.equal(saved.receipt.state, expected)
    assert.equal(saved.receipt.receiptId, "one")
    assert.equal(saved.receipt.runId, "approved")
    assert.equal(saved.key, f.sent(submit)[0].idempotency_key)
    assert.equal(f.sent(lookup).length, 1)
    assert.ok((await f.turn()).ok)
    assert.equal(f.sent(lookup).length, expected === "queued" || expected === "checking" ? 2 : 1)
    assert.equal(f.sent(submit).length, 1)
    assert.deepEqual(f.queue().replies, [saved])
  }))
}

for (const phase of ["before", "after"]) for (const change of ["login", "workspace", "sign-out", "dispose"]) {
  test(`disconnect after a later ${change} ${phase} reply dispatch`, () => windowTest(async f => {
    const tool = await reviewAction(f, "reply")
    const pause = gate()
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    let held = false
    if (phase === "before") Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const answer = await run(spec)
      if (!held && JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") {
        held = true
        await pause.wait
      }
      return answer
    } })
    f.responses[tool] = async () => {
      held = true
      await pause.wait
      return { reply_id: "known", run_id: "original" }
    }
    try {
      await f.press("confirm")
      assert.ok(held)
      assert.equal(f.queue().replies[0].receipt.state, "checking")
      if (change === "dispose") f.dispose()
      else if (change === "sign-out") f.changeAccount(null)
      else if (change === "workspace") f.changeAccount({ workspaceId: "12345678-1111-2222-3333-777777777777", profile: f.profile })
      else f.changeAccount({ workspaceId: f.workspaceId, profile: "other" }, false)
      await flush()
    } finally { pause.release(); await flush() }
    const saved = f.queue().replies
    assert.equal(saved.length, phase === "after" ? 1 : 0)
    if (phase === "after") {
      assert.equal(saved[0].key, f.sent(tool)[0].idempotency_key)
      assert.deepEqual(saved[0].receipt, { state: "queued", receiptId: "known", runId: "original" })
    }
    assert.equal(f.sent(tool).length, saved.length)
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    if (change !== "dispose") assert.doesNotMatch(f.words(), /Monday works|Sam Lee/)
  }))
}

for (const phase of ["before", "after"]) {
  test(`disconnect and a replaced Ollie folder ${phase} reply dispatch`, () => windowTest(async f => {
    const tool = await reviewAction(f, "reply")
    const pause = gate()
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    let held = false
    if (phase === "before") Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      const answer = await run(spec)
      if (!held && JSON.parse(spec.stdin!).updates?.[0]?.name === "queue") {
        held = true
        await pause.wait
      }
      return answer
    } })
    f.responses[tool] = async () => {
      held = true
      await pause.wait
      return { reply_id: "known", run_id: "original" }
    }
    const file = f.path("queue")
    const folder = resolve(file, "..")
    const original = folder + "-saved"
    let saved = ""
    try {
      await f.press("confirm")
      assert.ok(held)
      saved = read(file)
      f.peer().disconnect()
      renameSync(folder, original)
      mkdirSync(folder)
      writeFileSync(file, saved)
    } finally { pause.release(); await flush() }
    assert.equal(read(file), saved)
    assert.equal(read(join(original, "smore-linkedin-queue.json")), saved)
    assert.equal(f.sent(tool).length, phase === "after" ? 1 : 0)
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    assert.ok((await f.turn()).ok)
    assert.equal(f.queue().replies[0].receipt.state, "checking")
    assert.equal(f.sent(tool).length, phase === "after" ? 1 : 0)
  }))
}

async function renewedListing(f: Desktop, change: string) {
  const tool = "smore_list_linkedin_connections"
  const original = f.responses[tool]
  const pause = gate()
  const auth = renewOn(f, tool, () => pause.wait)
  const request = f.start(tool)
  const sender = { ...f.sender }
  if (change === "member") sender.member_urn = "urn:li:fsd_profile:replacement"
  if (change === "disconnected") sender.status = "disconnected"
  if (change === "permission") sender.can_send = false
  if (change === "renamed") sender.display_name = "Morgan Pat"
  try {
    await flush()
    assert.equal(auth.renewals(), 1)
    assert.ok((await f.turn(tool)).ok)
    f.responses[tool] = () => ({ connections: [sender] })
  } finally { pause.release(); await flush(); f.responses[tool] = original }
  assert.deepEqual(JSON.parse(f.peer().take(request)!).value.connections, [sender])
  assert.equal(auth.attempts.length, 3)
  assert.deepEqual(auth.attempts[2].json, auth.attempts[0].json)
}

for (const change of ["same", "member", "disconnected", "renamed", "permission"]) {
  for (const action of ["reply", "enrollment", "sequence"]) {
    test(`a retried connection listing during ${action} review: ${change}`, () => windowTest(async f => {
      const tool = await reviewAction(f, action)
      const before = existsSync(f.path("queue")) ? f.queue() : blank()
      await renewedListing(f, change)
      await f.press("confirm")
      assert.equal(f.sent(tool).length, change === "same" ? 1 : 0)
      if (change !== "same") assert.deepEqual(existsSync(f.path("queue")) ? f.queue() : blank(), before)
    }))
  }
}

for (const change of ["same", "member", "disconnected"]) {
  test(`a retried connection listing with a pending suggestion: ${change}`, () => windowTest(async f => {
    const receipt = { draft_id: "slow" }
    const started = { ...receipt, platform: "linkedin", type: "invite", state: "queued", poll_after_s: 125 }
    f.responses.smore_draft_linkedin_message = () => started
    f.responses.smore_get_draft = () => ({ ...started, state: "ready", options: [{ body: "Hi Sam!" }] })
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-retry" }
    assert.equal((await f.turn("smore_draft_linkedin_message", args)).value.state, "queued")
    await renewedListing(f, change)
    await observeSender(f, "same")
    const now = Date.now
    Date.now = () => now() + 126000
    try {
      const result = await f.turn("ollie_check_draft", receipt)
      assert.equal(result.ok, change === "same")
      assert.deepEqual(f.sent("smore_get_draft"), change === "same" ? [receipt] : [])
    } finally { Date.now = now }
  }))
}

for (const readTool of ["smore_get_linkedin_activity_policy", "smore_list_linkedin_conversations"]) {
  for (const change of ["same", "count", "member", "restored", "disconnected", "duplicate", "absent"]) {
    test(`target sender during ${readTool}: ${change}`, () => windowTest(async f => {
      const { tool, other, next } = await targetingChange(f)
      await f.press("tab", "Settings")
      const files = () => [read(f.path("settings")), read(f.path("icp"))]
      const prior = files()
      const list = "smore_list_linkedin_connections"
      const accounts = f.responses[list]
      const respond = f.responses[readTool]
      const pause = gate()
      let held = false
      f.responses[readTool] = async args => { held = true; await pause.wait; return respond(args) }
      const save = f.start(tool, next)
      try {
        await flush()
        assert.ok(held)
        const row = { ...other }
        if (change === "member" || change === "restored") row.member_urn = "urn:li:fsd_profile:replacement"
        if (change === "disconnected") row.status = "disconnected"
        if (change === "count") row.confirmed_linkedin_sends_count = 101
        f.responses[list] = () => ({ connections: change === "duplicate" ? [f.sender, row, row] :
          change === "absent" ? [f.sender] : [f.sender, row] })
        assert.ok((await f.turn(list)).ok)
        if (change === "restored") {
          f.responses[list] = accounts
          assert.ok((await f.turn(list)).ok)
        }
      } finally { pause.release(); await flush(); f.responses[list] = accounts }
      const saved = change === "same" || change === "count"
      const answer = JSON.parse(f.peer().take(save)!)
      assert.equal(answer.ok, saved)
      if (saved) {
        assert.deepEqual(answer.value, { saved: true })
        assert.deepEqual(JSON.parse(files()[1]).sessions[f.session], next)
        assert.equal(JSON.parse(files()[0]).sessions[f.session].channel.sender, other.connection_id)
        if (change === "count") assert.match(f.words(), /101 \/ 100 confirmed sends/)
      } else assert.deepEqual(files(), prior)
      assert.ok(f.words().includes(saved ? other.member_urn : f.sender.member_urn))
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
      await f.press("tab", "Settings")
      assert.ok(f.words().includes(saved ? other.member_urn : f.sender.member_urn))
    }))
  }
}

for (const timing of ["during preview", "after staging"]) for (const change of ["same", "member", "renamed"]) {
  test(`hourly sender refresh ${timing}: ${change}`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const preview = "smore_preview_linkedin_template"
    const stage = "ollie_stage_sequence"
    const args = { connection_id: f.sender.connection_id, defaults_revision: 8 }
    assert.ok((await f.turn(preview, { name: "after_accept", person_id: f.person_id })).ok)
    const replacement = { ...f.sender }
    if (change === "member") replacement.member_urn = "urn:li:fsd_profile:replacement"
    if (change === "renamed") replacement.display_name = "Morgan Pat"
    const respond = f.responses[preview]
    const pause = gate()
    let held = false
    if (timing === "during preview") f.responses[preview] = async input => {
      held = true
      await pause.wait
      return respond(input)
    }
    const request = f.start(stage, args)
    try {
      await flush()
      assert.equal(held, timing === "during preview")
      if (!held) assert.equal(f.queue().activations[0].review.sender.member_urn, f.sender.member_urn)
      f.responses.smore_list_linkedin_connections = () => ({ connections: [replacement] })
      f.responses.smore_get_linkedin_activity_policy = () => ({ ...f.policy, sender_urn: replacement.member_urn })
      f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
      await hourly()
    } finally { pause.release(); await flush() }
    const answer = JSON.parse(f.peer().take(request)!)
    assert.equal(answer.ok, change === "same" || timing === "after staging")
    await f.press("tab", "Outreach")
    if (change !== "same") {
      if (timing === "during preview") assert.equal(existsSync(f.path("queue")), false)
      assert.equal(f.tree().some(w => w.key === "sequence:8"), false)
      assert.ok((await f.turn(stage, args)).ok)
    }
    assert.equal(f.queue().activations.length, 1)
    const item = f.queue().activations[0]
    assert.equal(item.review.sender.member_urn, replacement.member_urn)
    assert.equal(item.review.sender.display_name, replacement.display_name)
    assert.equal(item.state, "new")
    assert.equal((await f.turn(stage, args)).error, "revision_conflict")
    await f.press("sequence:8")
    assert.ok(f.words().includes(replacement.member_urn))
    await f.press("cancel")
    assert.deepEqual(f.sent("smore_apply_linkedin_automation"), [])
  }))
}

for (const change of ["same", "member", "disconnected"]) {
  test(`a retried connection listing before a generic draft: ${change}`, () => windowTest(async f => {
    const tool = "smore_draft_linkedin_message"
    const args = { type: "invite", source_text: "Hello Sam", idempotency_key: "draft-after-renewal" }
    await renewedListing(f, change)
    assert.equal((await f.turn(tool, args)).ok, change === "same")
    assert.deepEqual(f.sent(tool), change === "same" ? [args] : [])
    assert.equal(f.sent("smore_get_draft").length, change === "same" ? 1 : 0)
  }))
}

for (const action of ["targeting", "sender"]) for (const timing of ["queued", "committed"]) {
  for (const change of ["same", "member", "restored"]) {
    test(`${action} with a ${timing} save and a newer listing: ${change}`, () => windowTest(async f => {
      const { tool, other, next } = await targetingChange(f)
      const receipt = timing === "queued" ? await olderReceipt(f) : undefined
      await f.press("tab", "Settings")
      const service = f.ctx.GetService("Process")
      const run = service.RunAsync
      const saved = gate()
      let writes = 0
      Object.assign(service, { async RunAsync(spec: ProcessSpec) {
        const answer = await run(spec)
        if (JSON.parse(spec.stdin!).updates?.[0]?.name === "settings") {
          writes++
          await saved.wait
        }
        return answer
      } })
      const list = "smore_list_linkedin_connections"
      const accounts = f.responses[list]
      const before = [read(f.path("settings")), read(f.path("icp"))]
      let id = ""
      try {
        if (receipt) {
          receipt.polling.release()
          await flush()
          assert.ok(receipt.held())
        }
        if (action === "targeting") id = f.start(tool, next)
        else await f.press("sender", other.connection_id)
        await flush()
        assert.equal(writes, receipt ? 0 : 1)
        const row = change === "same" ? other : { ...other, member_urn: "urn:li:fsd_profile:replacement" }
        f.responses[list] = () => ({ connections: [f.sender, row] })
        assert.ok((await f.turn(list)).ok)
        if (change === "restored") {
          f.responses[list] = accounts
          assert.ok((await f.turn(list)).ok)
        }
      } finally { receipt?.saving.release(); saved.release(); await flush() }
      if (id) assert.equal(JSON.parse(f.peer().take(id)!).ok, change === "same")
      const committed = change === "same" || timing === "committed"
      assert.equal(writes, committed ? 1 : 0)
      if (!committed) assert.deepEqual([read(f.path("settings")), read(f.path("icp"))], before)
      if (change === "same") assert.ok(f.words().includes(other.member_urn))
      else if (committed) {
        assert.ok(!f.words().includes(other.member_urn))
        assert.ok(!f.words().includes(f.sender.member_urn))
        assert.match(f.words(), /Reload/)
      } else assert.ok(f.words().includes(f.sender.member_urn))
      await f.press("cadence")
      const expected = committed ? other.connection_id : f.sender.connection_id
      assert.equal(JSON.parse(read(f.path("settings"))).sessions[f.session].channel.sender, expected)
      if (action === "targeting") assert.equal(JSON.parse(read(f.path("icp"))).sessions[f.session].connection_id, expected)
      if (receipt) assert.equal(f.queue().replies[0].receipt.state, "sent")
      assert.deepEqual(f.dispatched, [])
    }))
  }
}

for (const action of ["leads", "sequence"]) for (const change of ["same", "member", "restored"]) {
  test(`${action} staging behind a preference write with a newer listing: ${change}`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    const settings = gate()
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    let writing = false
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      if (JSON.parse(spec.stdin!).updates?.[0]?.name === "settings") {
        writing = true
        await settings.wait
      }
      return run(spec)
    } })
    const policy = "smore_get_linkedin_activity_policy"
    f.refusals.set(policy, "charge_pending")
    const args = { connection_id: f.sender.connection_id }
    const { signal_type, observed_at } = (await f.turn("smore_lookup_linkedin_post_comments")).value
    assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
    const stage = () => action === "leads" ?
      f.start("ollie_stage_leads", { ...args, leads: [{ ...f.lead, signal_type, observed_at }] }) :
      f.start("ollie_stage_sequence", { ...args, defaults_revision: 8 })
    let id = ""
    try {
      await hourly()
      assert.ok(writing)
      f.refusals.delete(policy)
      id = stage()
      await flush()
      assert.equal(existsSync(f.path("queue")), false)
      assert.equal(f.peer().take(id), null)
      await observeSender(f, change)
    } finally { settings.release(); await flush() }
    assert.equal(JSON.parse(f.peer().take(id)!).ok, change === "same")
    assert.equal(existsSync(f.path("queue")), change === "same")
    if (change !== "same") {
      await observeSender(f, "same")
      const next = stage()
      await flush()
      assert.ok(JSON.parse(f.peer().take(next)!).ok)
    }
    assert.equal((action === "leads" ? f.queue().cards : f.queue().activations).length, 1)
    assert.deepEqual(f.dispatched, [])
  }))
}

for (const outcome of ["checking", "applied", "paused"]) {
  test(`a replacement member cannot overwrite a ${outcome} activation`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    await f.press("tab", "Outreach")
    const apply = await reviewAction(f, "sequence")
    if (outcome === "checking") f.responses[apply] = () => { throw new Error("Missing acknowledgement") }
    if (outcome === "paused") f.responses[apply] = () => ({ defaults_revision: 8,
      results: [{ account_id: f.sender.connection_id, sender_urn: f.sender.member_urn, result: "paused" }] })
    await f.press("confirm")
    const prior = f.queue().activations[0]
    assert.equal(prior.state, outcome === "paused" ? "blocked" : outcome)
    const replacement = { ...f.sender, member_urn: "urn:li:fsd_profile:replacement" }
    f.responses.smore_list_linkedin_connections = () => ({ connections: [replacement] })
    f.responses.smore_get_linkedin_activity_policy = () => ({ ...f.policy, sender_urn: replacement.member_urn })
    f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
    await hourly()
    const args = { connection_id: f.sender.connection_id, defaults_revision: 8 }
    assert.equal((await f.turn("ollie_stage_sequence", args)).error, "revision_conflict")
    assert.deepEqual(f.queue().activations, [prior])
    assert.equal(f.sent(apply).length, 1)
  }))
}

const preferences = ["targeting", "sender", "learning", "opt-out", "threshold"]
for (const action of preferences) for (const disconnect of [false, true]) for (const lost of [false, true]) {
  const name = `charge_pending during a ${action} save with disconnect=${disconnect}`
  test(lost ? `${name} and lost acknowledgement` : name, () => windowTest(async f => {
    const { tool, other, next } = await targetingChange(f)
    if (action === "threshold") {
      const get = f.ctx.GetService
      Object.assign(f.ctx, { GetService: (name: "Dialog") => name === "Dialog" ? { PromptAsync: async () => "5" } : get(name) })
      f.peer().disconnect()
      assert.ok((await f.turn()).ok)
    }
    if (action === "opt-out") {
      await f.press("tab", "Settings")
      await f.press("learning")
      assert.equal(f.control("learning").checked, true)
    }
    const hourly = await hourlyTick(f)
    const policy = "smore_get_linkedin_activity_policy"
    const http = f.ctx.GetService("Http")
    const fetch = http.FetchAsync
    const reading = gate()
    const saving = gate()
    let held = false, writes = 0
    Object.assign(http, { async FetchAsync(req: HttpRequest) {
      if (!held && req.json?.params.name === policy) {
        held = true
        await reading.wait
        return { status: 200, ok: true, json: { id: req.json.id, jsonrpc: "2.0",
          result: { isError: true, content: [{ type: "text", text: "charge_pending" }] } } }
      }
      return fetch(req)
    } })
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      if (JSON.parse(spec.stdin!).updates?.[0]?.name === "settings" && ++writes === 1) {
        await saving.wait
        const answer = await run(spec)
        if (lost) throw new Error("Missing acknowledgement")
        return answer
      }
      return run(spec)
    } })
    let request = ""
    try {
      const check = hourly()
      await flush()
      assert.ok(held)
      if (action === "targeting") request = f.start(tool, next)
      else await f.press(action === "opt-out" ? "learning" : action, other.connection_id)
      await flush()
      assert.equal(writes, 1)
      reading.release()
      await check
      await flush()
      assert.match(f.words(), /charge is unconfirmed/)
      if (disconnect) {
        f.peer().disconnect()
        f.start()
        await flush()
      }
    } finally { reading.release(); saving.release(); await flush() }
    if (request && !disconnect) assert.deepEqual(JSON.parse(f.peer().take(request)!), { ok: true, value: { saved: true } })
    const settings = JSON.parse(read(f.path("settings"))).sessions[f.session]
    const sender = action === "targeting" || action === "sender" ? other : f.sender
    if (action === "targeting") assert.deepEqual(JSON.parse(read(f.path("icp"))).sessions[f.session], next)
    assert.equal(settings.channel.sender, sender.connection_id)
    assert.equal(settings.tickCadence, 0)
    assert.equal(settings.learningEnabled, action === "learning")
    assert.equal(settings.learningThreshold, action === "threshold" ? 5 : 100)
    await f.press("tab", "Settings")
    assert.ok(f.words().includes(sender.member_urn))
    assert.equal(f.control("cadence").checked, false)
    assert.equal(f.control("learning").checked, action === "learning")
    f.peer().disconnect()
    assert.ok((await f.turn()).ok)
    await f.press("tab", "Settings")
    assert.ok(f.words().includes(sender.member_urn))
    assert.equal(f.control("cadence").checked, false)
    assert.equal(f.control("learning").checked, action === "learning")
  }))
}

for (const change of ["edited", "missing", "committed"]) {
  test(`a lost acknowledgement for a charge pause before opt-out: ${change}`, () => windowTest(async f => {
    await f.press("tab", "Settings")
    await f.press("learning")
    const hourly = await hourlyTick(f)
    const service = f.ctx.GetService("Process")
    const run = service.RunAsync
    const saving = gate()
    let writes = 0
    const path = f.path("settings")
    Object.assign(service, { async RunAsync(spec: ProcessSpec) {
      if (JSON.parse(spec.stdin!).updates?.[0]?.name !== "settings" || ++writes !== 1) return run(spec)
      await saving.wait
      if (change !== "missing") await run(spec)
      if (change === "edited") {
        const data = JSON.parse(read(path))
        data.sessions[f.session].learningEnabled = false
        data.sessions[f.session].learningThreshold = 17
        writeFileSync(path, JSON.stringify(data))
      }
      throw new Error("Missing acknowledgement")
    } })
    const policy = "smore_get_linkedin_activity_policy"
    f.refusals.set(policy, "charge_pending")
    try {
      await hourly()
      assert.equal(writes, 1)
      f.refusals.delete(policy)
      await f.press("learning")
      f.peer().disconnect()
      f.start()
    } finally { saving.release(); await flush() }
    const settings = JSON.parse(read(path)).sessions[f.session]
    assert.equal(settings.learningThreshold, change === "edited" ? 17 : 100)
    assert.equal(settings.learningEnabled, false)
    assert.equal(settings.tickCadence, 0)
    assert.equal(writes, 2)
    assert.deepEqual(f.dispatched, [])
  }))
}

for (const timing of ["before", "during", "after", "lost acknowledgement"]) for (const otherSession of [false, true]) {
  test(`standalone windows sharing approvals: ${timing}, other session=${otherSession}`, async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "ollie-local-")))
    const previous = Object.getOwnPropertyDescriptor(globalThis, "task")
    Object.defineProperty(globalThis, "task", { configurable: true, value: {
      spawn: (fn: () => Promise<void>) => { void fn() }, defer: (fn: () => Promise<void>) => { void Promise.resolve().then(fn) },
      wait: async () => {}, delay: () => ({ cancel() {} }),
    } })
    const a = desktop(directory, false)
    const b = desktop(directory, false)
    Object.assign(b.ctx.GetService("Store"), { Memory: a.ctx.GetService("Store").Memory })
    const files = new Map<string, string>()
    const path = ".opencode/smore-linkedin-queue.json"
    const file = (): Record<string, Queue> => JSON.parse(files.get(path)!).sessions
    const session = otherSession ? JSON.stringify([b.workspaceId, directory, "different-local-session"]) : b.session
    const tool = "smore_submit_linkedin_message"
    const receipt = gate(), write = gate()
    const ack = { reply_id: "one", run_id: "approved" }
    const overlap = timing === "during" || timing === "lost acknowledgement"
    let held = false
    const now = Date.now
    try {
      const setup = await loadPanel()
      for (const f of [a, b]) {
        const secrets = f.ctx.GetService("Secrets")
        const lookup = secrets.GetAsync
        Object.assign(secrets, { async GetAsync(key: string) {
          const value = await lookup(key)
          if (!value) return null
          const grant = JSON.parse(value)
          delete grant.camp
          return JSON.stringify(grant)
        } })
        const contracts = f.ctx.GetService("Contracts")
        const use = contracts.Use
        Object.assign(contracts, { Use: (name: string) => ({ ...use(name), Get: () => undefined }) })
        if (f === b && otherSession) {
          const sessions = f.ctx.GetService("Sessions")
          const routed = sessions.Routed
          Object.assign(sessions, { Routed() {
            const active = routed()
            return active ? { ...active, id: "different-local-session" } : active
          } })
        }
        let serial = 0
        Object.assign(f.ctx.GetService("System"), { RandomId: () => `${f === a ? "a" : "b"}-${++serial}` })
        const active = () => f.ctx.GetService("Sessions").Routed()?.directory === directory
        mockPrivate(f.ctx, {
          async StatAsync(name: string) { return { exists: active() && files.has(name), isDir: false } },
          async ReadFileAsync(name: string) { return { text: active() && files.get(name) } },
          async WriteFileAsync(name: string, value: string) {
            assert.ok(active())
            const deferred = f === a && name === path && JSON.parse(value).sessions[a.session].replies[0].receipt.state === "queued"
            if (deferred && overlap) {
              held = true
              await write.wait
            }
            files.set(name, value)
            if (deferred && timing === "lost acknowledgement") throw new Error("Missing acknowledgement")
            return { ok: true }
          },
        })
        setup(f.ctx)
      }
      assert.notEqual(a.ctx.GetService("Workspace"), b.ctx.GetService("Workspace"))
      const second = "urn:li:conversation:other"
      const message = { ...(b.responses.smore_get_linkedin_conversation({}) as { items: object[] }).items[0], conversation_urn: second }
      const row = { ...(b.responses.smore_list_linkedin_conversations({}) as { items: object[] }).items[0], urn: second, last_message: message }
      b.responses.smore_list_linkedin_conversations = () => ({ items: [row] })
      b.responses.smore_get_linkedin_conversation = () => ({ items: [message] })
      b.responses[tool] = () => { throw new Error("Lost response") }
      a.responses[tool] = async () => { await receipt.wait; return ack }
      a.responses.smore_get_linkedin_reply = () => ({ ...ack, delivery: "sent", conversation_urn: "urn:li:conversation:sam",
        expected_inbound_urn: "incoming" })
      a.route(false)
      await flush()
      await reviewSam(a)
      await a.press("confirm")
      assert.equal(a.sent(tool).length, 1)
      assert.equal(file()[a.session].replies[0].receipt.state, "checking")
      a.route(true)
      await flush()
      receipt.release()
      await flush()
      const submit = async () => {
        await b.press("tab", "Inbox")
        await b.press(JSON.stringify([b.sender.member_urn, second, ""]))
        b.control("reply:input").editor!.SetText("Second conversation.")
        await b.press("reply")
        await b.press("confirm")
      }
      if (timing !== "after") {
        b.route(false)
        await flush()
      }
      if (timing === "before") await submit()
      a.route(false)
      await flush()
      assert.equal(held, overlap)
      if (overlap) {
        Date.now = () => now() + 180000
        await submit()
        Date.now = now
        write.release()
        await flush()
        if (!b.sent(tool).length) {
          await b.press("reload")
          await submit()
        }
      }
      if (timing === "after") {
        b.route(false)
        await flush()
        await submit()
      }
      assert.equal(b.sent(tool).length, 1)
      await b.press("reload")
      await b.press("tab", "Inbox")
      await b.press(JSON.stringify([b.sender.member_urn, second, ""]))
      if (b.tree().some(w => w.key === "reply:input")) {
        b.control("reply:input").editor!.SetText("Second conversation.")
        await b.press("reply")
        await b.press("confirm")
      }
      assert.equal(b.sent(tool).length, 1)
      assert.match(b.words(), /Checking delivery/)
      const saved = file()
      assert.deepEqual(Object.keys(saved).sort(), [...new Set([a.session, session])].sort())
      assert.equal(saved[session].replies.find(r => r.args.conversation_urn === second)?.key, b.sent(tool)[0].idempotency_key)
      const first = saved[a.session].replies.find(r => r.key === a.sent(tool)[0].idempotency_key)
      assert.deepEqual(first?.receipt, { state: "sent", receiptId: ack.reply_id, runId: ack.run_id })
      assert.equal(a.sent(tool).length, 1)
    } finally {
      Date.now = now
      receipt.release()
      write.release()
      a.dispose()
      b.dispose()
      if (previous) Object.defineProperty(globalThis, "task", previous)
      else Reflect.deleteProperty(globalThis, "task")
      rmSync(directory, { force: true, recursive: true })
    }
  })
}

for (const outcome of ["lock", "lost lock", "accepted", "blocked", "conversation_changed", "activity_conflict", "unknown", "changed", "receipt save", "lost receipt save",
    "failed receipt save", "failed opt-out", "saved opt-out", "changed opt-out"]) for (const early of [false, true]) {
  test(`standalone reply across a session switch: ${outcome}, return early=${early}`, async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "ollie-local-")))
    const previous = Object.getOwnPropertyDescriptor(globalThis, "task")
    Object.defineProperty(globalThis, "task", { configurable: true, value: {
      spawn: (fn: () => Promise<void>) => { void fn() }, defer: (fn: () => Promise<void>) => { void Promise.resolve().then(fn) },
      wait: async () => {}, delay: () => ({ cancel() {} }),
    } })
    const f = desktop(directory, false)
    const pause = gate()
    const local = new Map<string, string>()
    const other = new Map<string, string>()
    const path = ".opencode/smore-linkedin-queue.json"
    const prefs = ".opencode/smore-linkedin-settings.json"
    const consent = outcome.endsWith("opt-out")
    const saving = outcome.endsWith("receipt save")
    const saved = (): Queue => JSON.parse(local.get(path)!).sessions[f.session]
    const files = () => f.ctx.GetService("Sessions").Routed()?.directory === directory ? local : other
    const lock = outcome.endsWith("lock")
    let held = false
    try {
      const secrets = f.ctx.GetService("Secrets")
      const lookup = secrets.GetAsync
      Object.assign(secrets, { async GetAsync(key: string) {
        const value = await lookup(key)
        if (!value) return null
        const grant = JSON.parse(value)
        delete grant.camp
        return JSON.stringify(grant)
      } })
      const contracts = f.ctx.GetService("Contracts")
      const use = contracts.Use
      Object.assign(contracts, { Use: (name: string) => ({ ...use(name), Get: () => undefined }) })
      mockPrivate(f.ctx, {
        async StatAsync(name: string) { return { exists: files().has(name), isDir: false } },
        async ReadFileAsync(name: string) { return { text: files().get(name) } },
        async WriteFileAsync(name: string, value: string) {
          if (!held && ((consent && name === prefs && !JSON.parse(value).sessions[f.session].learningEnabled) ||
              (saving && name === path && JSON.parse(value).sessions[f.session].replies[0].receipt.state === "queued"))) {
            held = true
            const original = files()
            await pause.wait
            if (outcome.startsWith("failed") || outcome === "changed opt-out") throw new Error("Write failed")
            original.set(name, value)
            if (outcome.startsWith("lost")) throw new Error("Missing acknowledgement")
            return { ok: true }
          }
          files().set(name, value)
          if (lock && !held && name === path) {
            held = true
            await pause.wait
            if (outcome === "lost lock") throw new Error("Missing acknowledgement")
          }
          return { ok: true }
        },
      })
      const setup = await loadPanel()
      setup(f.ctx)
      f.route(false)
      await flush()
      if (consent) {
        await f.press("tab", "Settings")
        await f.press("learning")
        assert.ok(f.control("learning").checked)
        await f.press("learning")
        assert.ok(held)
        f.route(true)
        await flush()
        if (outcome === "changed opt-out") {
          const value = JSON.parse(local.get(prefs)!)
          value.sessions[f.session].learningThreshold = 204
          local.set(prefs, JSON.stringify(value))
        }
        if (early) f.route(false)
        await flush()
        pause.release()
        await flush()
        if (!early) f.route(false)
        await flush()
        const latest = JSON.parse(local.get(prefs)!).sessions[f.session]
        assert.equal(other.size, 0)
        assert.equal(latest.learningEnabled, outcome !== "saved opt-out")
        assert.equal(latest.learningThreshold, outcome === "changed opt-out" ? 204 : 100)
        if (latest.learningEnabled) assert.match(f.words(), /Couldn’t save your opt-out/)
        else assert.doesNotMatch(f.words(), /Couldn’t save your opt-out/)
        await f.press("tab", "Settings")
        assert.equal(f.control("learning").checked, false)
        assert.deepEqual(f.dispatched, [])
        return
      }
      const tool = await reviewAction(f, "reply")
      const http = f.ctx.GetService("Http")
      const fetch = http.FetchAsync
      Object.assign(http, { async FetchAsync(req: HttpRequest) {
        if (!saving && req.json?.params.name === tool) {
          held = true
          await pause.wait
        }
        return fetch(req)
      } })
      const receipt = { reply_id: "one", run_id: "approved" }
      const conflict = outcome === "conversation_changed" || outcome === "activity_conflict"
      if (conflict) f.refusals.set(tool, outcome)
      else if (outcome === "blocked" || outcome === "unknown") f.refusals.set(tool, outcome === "unknown" ? "send_unknown" : "credits_required")
      else f.responses[tool] = () => receipt
      f.responses.smore_get_linkedin_reply = () => ({ ...receipt, delivery: "sent",
        conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming" })
      await f.press("confirm")
      assert.ok(held)
      assert.equal(saved().replies[0].receipt.state, "checking")
      f.route(true)
      await flush()
      const changed = saved()
      if (outcome === "changed") {
        changed.replies[0].args = { ...changed.replies[0].args, body: "Changed in another window." }
        local.set(path, JSON.stringify({ version: 1, sessions: { [f.session]: changed } }))
      }
      if (early) f.route(false)
      await flush()
      if (!early && !saving && !lock) {
        await f.press("tab", "Inbox")
        await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
        f.control("reply:input").editor!.SetText("Different chat, same sender.")
      }
      pause.release()
      await flush()
      if (!early && !saving && !lock) assert.equal(f.control("reply:input").editor!.Text(), "Different chat, same sender.")
      if (!early) f.route(false)
      await flush()
      assert.equal(other.size, 0)
      assert.equal(f.sent(tool).length, lock ? 0 : 1)
      if (lock) {
        assert.deepEqual(saved(), blank())
        await reviewSam(f)
        await f.press("confirm")
        assert.equal(f.sent(tool).length, 1)
        assert.equal(saved().replies[0].receipt.state, "sent")
      } else if (outcome === "changed") assert.deepEqual(saved(), changed)
      else {
        const state = outcome === "unknown" ? "checking" : outcome === "blocked" || conflict ? "blocked" : "sent"
        assert.equal(saved().replies[0].receipt.state, state)
        if (state === "sent") assert.deepEqual(saved().replies[0].receipt, { state, receiptId: "one", runId: "approved" })
      }
      assert.ok(!local.get(path)!.includes(f.access))
      assert.ok(!local.get(path)!.includes(f.refresh))
    } finally {
      pause.release()
      f.dispose()
      if (previous) Object.defineProperty(globalThis, "task", previous)
      else Reflect.deleteProperty(globalThis, "task")
      rmSync(directory, { force: true, recursive: true })
    }
  })
}

for (const action of ["opt-out", "learning", "sender", "threshold", "unchanged"]) for (const lost of [false, true]) {
  const name = `standalone charge pause while saving ${action}`
  test(lost ? `${name} and lost acknowledgement` : name, async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "ollie-local-")))
    const previous = Object.getOwnPropertyDescriptor(globalThis, "task")
    Object.defineProperty(globalThis, "task", { configurable: true, value: {
      spawn: (fn: () => Promise<void>) => { void fn() }, defer: (fn: () => Promise<void>) => { void Promise.resolve().then(fn) },
      wait: async () => {}, delay: () => ({ cancel() {} }),
    } })
    const f = desktop(directory, false)
    const pause = gate()
    const files = new Map<string, string>()
    const path = ".opencode/smore-linkedin-settings.json"
    const saved = () => JSON.parse(files.get(path)!).sessions[f.session]
    let hold = false, blocked = false, interrupted = false
    try {
      const { ctx } = f
      const get = ctx.GetService
      const secrets = get("Secrets")
      const lookup = secrets.GetAsync
      Object.assign(secrets, { async GetAsync(key: string) {
        const value = await lookup(key)
        if (!value) return null
        const grant = JSON.parse(value)
        delete grant.camp
        return JSON.stringify(grant)
      } })
      const contracts = get("Contracts")
      const use = contracts.Use
      Object.assign(contracts, { Use: (name: string) => ({ ...use(name), Get: () => undefined }) })
      Object.assign(ctx, { GetService: (name: "Dialog") => name === "Dialog" ? { PromptAsync: async () => "14" } : get(name) })
      mockPrivate(ctx, {
        async StatAsync(name: string) { return { exists: files.has(name), isDir: false } },
        async ReadFileAsync(name: string) {
          const text = files.get(name)
          if (hold && !blocked && name === path) { blocked = true; await pause.wait }
          return { text }
        },
        async WriteFileAsync(name: string, value: string) {
          files.set(name, value)
          if (blocked && lost && !interrupted) {
            interrupted = true
            throw new Error("Missing acknowledgement")
          }
          return { ok: true }
        },
      })
      const setup = await loadPanel()
      setup(ctx)
      f.route(false)
      await flush()
      await f.press("tab", "Settings")
      if (action === "opt-out") await f.press("learning")
      const hourly = await hourlyTick(f)
      assert.equal(saved().tickCadence, 60)
      const other = { ...f.sender, connection_id: "another", member_urn: "urn:li:fsd_profile:replacement" }
      f.responses.smore_list_linkedin_connections = () => ({ connections: [f.sender, other] })
      f.responses.smore_get_linkedin_activity_policy = ({ connection_id }) => ({ ...f.policy, connection_id,
        sender_urn: connection_id === other.connection_id ? other.member_urn : f.sender.member_urn })
      f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
      const policy = "smore_get_linkedin_activity_policy"
      f.refusals.set(policy, "charge_pending")
      hold = true
      await hourly()
      await flush()
      assert.ok(blocked)
      f.refusals.delete(policy)
      if (action !== "unchanged") await f.press(action === "opt-out" ? "learning" : action, other.connection_id)
      pause.release()
      await flush()
      assert.equal(interrupted, lost)
      assert.equal(saved().tickCadence, 0)
      assert.equal(saved().learningEnabled, action === "learning")
      assert.equal(saved().channel.sender, action === "sender" ? other.connection_id : f.sender.connection_id)
      assert.equal(saved().learningThreshold, action === "threshold" ? 14 : 100)
      assert.equal(f.control("learning").checked, saved().learningEnabled)
      assert.equal(f.control("cadence").checked, false)
      assert.deepEqual(f.dispatched, [])
    } finally {
      pause.release()
      f.dispose()
      if (previous) Object.defineProperty(globalThis, "task", previous)
      else Reflect.deleteProperty(globalThis, "task")
      rmSync(directory, { force: true, recursive: true })
    }
  })
}

function mockPrivate(ctx: WindowContext, io: {
  StatAsync(path: string): Promise<{ exists: boolean }>
  ReadFileAsync(path: string): Promise<{ text: unknown }>
  WriteFileAsync(path: string, text: string): Promise<{ ok: boolean }>
}) {
  const files = ["settings", "icp", "queue"].map(k => `smore-linkedin-${k}.json`)
  Object.assign(ctx.GetService("App"), {
    async ListDataDirAsync() {
      const list = []
      for (const name of files) if ((await io.StatAsync(".opencode/" + name)).exists) list.push({ name })
      return list
    },
    async ReadDataFileAsync(name: string) {
      return files.includes(name) ? (await io.ReadFileAsync(".opencode/" + name)).text : null
    },
    async WriteDataFileAsync(name: string, text: string) {
      return files.includes(name) ? io.WriteFileAsync(".opencode/" + name, text) : { ok: true }
    },
  })
}

test("the installer can be repeated and removes only its own LinkedIn link", () => {
  const home = mkdtempSync(join(tmpdir(), "smore-install-"))
  try {
    const install = (...args: string[]) => execFileSync("sh", [join(checkout, "install.sh"), ...args],
      { env: { ...process.env, OPENCODE_CONFIG_DIR: home }, stdio: "pipe" })
    const dest = join(home, "plugins", blueprint.id)
    install()
    install()
    assert.equal(read(join(dest, "init.ts")), read(join(checkout, "gui/init.ts")))
    const skill = join(home, "skills/smore-linkedin-leads")
    assert.match(read(join(skill, "SKILL.md")), /smore_draft_batch/)
    assert.ok(existsSync(join(skill, "leads.py")))
    assert.throws(() => install("--uninstall", "other"))
    install("--uninstall")
    assert.equal(existsSync(dest), false)
    assert.equal(existsSync(skill), false)
    mkdirSync(skill)
    assert.throws(() => install())
    assert.equal(existsSync(dest), false)
    rmSync(skill, { recursive: true })
    symlinkSync(home, dest)
    assert.throws(() => install("--uninstall"))
    assert.throws(() => install())
    assert.equal(realpathSync(dest), realpathSync(home))
    rmSync(dest)
    mkdirSync(dest)
    assert.throws(() => install("--uninstall"))
    assert.throws(() => install())
    assert.equal(existsSync(dest), true)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test("Camp sign-out while reviewing a reply clears the panel, approval, badge and relay even without a foreground session", () => windowTest(async f => {
  let embedChecks = 0
  Object.assign(f.ctx.GetService("Embeds"), { Available: () => { embedChecks++; return false } })
  await f.press("tab", "Inbox")
  await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
  f.control("reply:input").editor!.SetText("Monday works.")
  await f.press("reply")
  const confirm = f.control("confirm")
  const peer = f.peer()
  const before = f.calls.length
  f.changeAccount(null)
  confirm.onPress!()
  await flush()
  assert.ok(f.withdrawn())
  assert.equal(f.badges.at(-1), 0)
  assert.equal(peer.request("expired"), false)
  assert.ok(f.words().includes("Sign in to S’more"))
  assert.ok(!f.words().includes("Monday works."))
  await f.press("signIn")
  assert.equal(f.opened(), 1)
  f.route(true)
  await flush()
  assert.ok(f.words().includes("Choose your S’more account in Camp"))
  assert.equal(f.control("signIn").label, "Sign in")
  assert.equal(embedChecks, 0)
  assert.ok(!f.tree().some(node => node.key === "limited"))
  assert.equal(f.calls.length, before)
  assert.deepEqual(f.dispatched, [])
}))

test("a workspace or user switch rejects the old grant before notification and while another local chat is open", () => windowTest(async f => {
  f.route(true)
  await f.press("tab", "Settings")
  await f.press("workspace")
  assert.equal(f.opened(), 1)
  await f.press("tab", "Outreach")
  const before = f.calls.length
  const first = f.peer()
  const tick = f.control("tick")
  for (const account of [{ profile: f.profile, workspaceId: "11111111-2222-3333-4444-555555555555" },
    { profile: "another-profile", workspaceId: f.workspaceId }]) {
    f.changeAccount(account, false)
    assert.equal(first.request("stale"), false)
    tick.onPress!()
    f.changeAccount(account)
    await flush()
    assert.ok(f.words().includes("Sign in to S’more"))
    assert.equal(f.badges.at(-1), 0)
    assert.equal(f.calls.length, before)
  }
  f.changeAccount({ workspaceId: f.workspaceId, profile: f.profile })
  await flush()
  assert.notEqual(f.peer(), first)
  assert.equal((await f.turn()).ok, true)
  assert.equal(f.badges.at(-1), 1)
}))

if (process.versions.bun) {
  const { check, manifest, scan } = await import("../scripts/check-rules.ts")
  const { syncCamp } = await import("../scripts/sync-camp.ts")

  test("Bun validates the plugin against the installed Desktop schema", () => {
    const { id } = manifest(checkout)
    const panel = Bun.TOML.parse(read(join(checkout, "gui/plugin.toml"))) as { name: string }
    assert.equal(id, blueprint.id)
    assert.equal(panel.name, blueprint.name)
  })

  test("the TypeScript scanner identifies comments without mistaking literals or a leading shebang for trivia", () => {
    for (const suffix of ["ts", "tsx", "mts", "cts", "js", "mjs", "cjs"]) {
      const scanFile = (text: string) => scan("example." + suffix, text, true)
      for (const text of [
        "// initial", "const value = 'ok' /* hidden */", "const value = `item ${1 /* hidden */} next`",
        "const value = `item ${1} next` // hidden", "/** docs */ function run() {}", "const a = /[/]/; // end",
        "const s = 'x';\n#!second",
      ]) assert.throws(() => scanFile(text))
      scanFile("#!/usr/bin/env bun\nconst value = 'https://example.net/*path*/'")
      scanFile("const value = `https://example.net/${1}/**`")
      scanFile("const value = /https?:\\/\\//")
    }
    scan("panel.tsx", "const v = <label>https://example.com</label>", true)
    assert.throws(() => scan("panel.tsx", "const v = <label>{/* hidden */}</label>", true), /comment/)
  })

  test("visible text rejects vendor and agent names in literals, templates and JSX", () => {
    for (const word of ["Claude", "anthropic", "OpenAI", "firecrawl", "scrapecreators", "alexandria", "Pinned session", "in chat",
      "Fire_Crawl", "Fire-Crawl", "Fire.Crawl", "Fire Crawl", "Scrape Creators", "scrape.creators", "Scrape_Creators",
      "Fiber", "fiber-ai", "Fiber AI", "FIBER.AI", "fiber_ai", "AnyAPI", "ANY.api", "Any API", "any-api", "any_api",
      "ember-v1", "ember-reply-v1", "prose-1"]) {
      for (const text of [`ui.text("${word}")`, `ui.text(\`a \${n} ${word}\`)`, `const v = <label>${word}</label>`]) {
        assert.throws(() => scan("panel.tsx", text, true), /wording/)
      }
    }
    assert.throws(() => scan("panel.ts", 'ui.text("Open" + "AI")', true), /wording/)
    for (const text of ['ui.text("Fi" + ("ber" as const))', 'ui.text(`Any-${"A"}PI`)', 'ui.text("Fi\\u0062er")',
      'ui.text("scrape" + ("_" + "creators"))']) assert.throws(() => scan("panel.ts", text, true), /wording/)
    assert.throws(() => scan("panel.ts", "class DraftManager {}", true), /noun/)
    scan("tests.ts", 'const vendor = "anthropic"', false)
  })

  test("a writer ID is only valid in the model argument of its own draft request", () => {
    for (const name of ["gui/adapter.ts", "adapter.ts"]) {
      for (const [tool, model] of [["reddit_post", "ember-v1"], ["reddit_reply", "ember-reply-v1"], ["linkedin_message", "prose-1"]]) {
        const request = `api.call<Writing>("smore_draft_${tool}", { model: "${model}" }, key)`
        scan(name, request, true)
        for (const bad of [request.replace("model:", "title:"), request.replace(model, "OpenAI"),
          request.replace("api.call", "ui.text"), request.replace(tool, "other"), `const data = { model: "${model}" }`]) {
          assert.throws(() => scan(name, bad, true), /wording/)
        }
        assert.throws(() => scan("gui/core/surface.ts", request, true), /wording/)
      }
    }
  })

  test("instructions allow only the one-line rule at every depth; prohibited folders and links fail closed", () => {
    const root = mkdtempSync(join(tmpdir(), "smore-rules-"))
    try {
      const nested = join(root, "gui", "nested")
      mkdirSync(nested, { recursive: true })
      for (const name of ["AGENTS.md", "CLAUDE.md"]) {
        const file = join(nested, name)
        for (const invalid of ["", "more", "Do not add or retain code comments.\n\n"]) {
          writeFileSync(file, invalid)
          assert.throws(() => check(root), /instructions/)
        }
        writeFileSync(file, "Do not add or retain code comments.\n")
        check(root)
      }
      for (const dir of [".claude", ".cursor", ".codex", ".agents", ".opencode"]) {
        mkdirSync(join(nested, dir))
        assert.throws(() => check(root), /prohibited/)
        rmSync(join(nested, dir), { recursive: true })
      }
      for (const name of ["AGENTS.override.md", "CLAUDE.local.md", "copilot-instructions.md", ".cursorrules", "GEMINI.md"]) {
        writeFileSync(join(nested, name), "extra instructions")
        assert.throws(() => check(root), /prohibited/)
        rmSync(join(nested, name))
      }
      symlinkSync(root, join(nested, "link"))
      assert.throws(() => check(root), /prohibited/)
    } finally { rmSync(root, { force: true, recursive: true }) }
  })

  test("the installer and panel assets reject comments and keep vendor names out of copy", () => {
    const root = mkdtempSync(join(tmpdir(), "smore-assets-"))
    try {
      mkdirSync(join(root, "gui"))
      writeFileSync(join(root, "install.sh"), `#!/bin/sh\nprintf '%s\\n' '#fff' "$#"\n`)
      writeFileSync(join(root, "gui/plugin.toml"), 'color = "#fff"\n')
      check(root)
      for (const [file, text, error] of [
        ["install.sh", "#!/bin/sh\nset -eu # comment\n", /comment/],
        ["gui/plugin.toml", 'color = "#fff" # comment\n', /comment/],
        ["gui/face.svg", "<svg><!-- hidden --></svg>", /comment/],
        ["gui/plugin.toml", 'description = "Any-API"\n', /wording/],
        ["gui/face.svg", "<svg><title>Fiber</title></svg>", /wording/],
        ["gui/labels.json", '{"title":"Scrape.Creators"}', /wording/],
        ["package.json", '{"description":"Fire_Crawl"}', /wording/],
      ] as const) {
        writeFileSync(join(root, file), text)
        assert.throws(() => check(root), error)
        rmSync(join(root, file))
      }
    } finally { rmSync(root, { force: true, recursive: true }) }
  })

  test("Camp sync checks the committed source, delegates to Desktop and verifies bytes and the notice pin", () => {
    const temp = realpathSync(mkdtempSync(join(tmpdir(), "smore-sync-")))
    try {
      const repo = join(temp, "source")
      const camp = join(temp, "camp")
      const template = join(temp, "trusted template")
      const desktop = join(camp, "packages/desktop")
      const notice = join(desktop, "THIRD_PARTY_NOTICES.md")
      const script = join(desktop, "scripts/sync-smore-plugin.mjs")
      mkdirSync(repo)
      mkdirSync(template)
      for (const part of ["gui", "package.json", "LICENSE"]) cpSync(join(checkout, part), join(repo, part), { recursive: true })
      const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: "pipe" }).trim()
      git("init", "-q")
      git("add", "gui", "LICENSE", "package.json")
      git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture")
      mkdirSync(join(desktop, "plugins"), { recursive: true })
      mkdirSync(join(desktop, "scripts"))
      writeFileSync(notice, "# Notices\n")
      const { id, version } = manifest(repo)
      const commit = git("rev-parse", "HEAD")
      const pin = `[${id} v${version}](https://github.com/teslashibe/${id}/tree/${commit})`
      const expected = `# Notices\n\n---\n\n## ${id}\n\n${pin}\n\n${read(join(repo, "LICENSE"))}`
      const fixture = join(desktop, "fixture.md")
      writeFileSync(fixture, expected)
      const copy = `
import { cpSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
process.chdir(join(import.meta.dir, ".."))
const args = process.argv.slice(2)
writeFileSync("args.json", JSON.stringify(args), { mode: 0o600 })
cpSync(join(args[0], "gui"), "plugins/smore-linkedin", { recursive: true })
writeFileSync("THIRD_PARTY_NOTICES.md", readFileSync("fixture.md"), { mode: 0o600 })
`
      writeFileSync(script, copy)
      const sync = () => syncCamp(repo, camp)
      const target = sync()
      assert.deepEqual(JSON.parse(read(join(desktop, "args.json"))), [repo])
      assert.equal(read(join(target, "init.ts")), read(join(repo, "gui/init.ts")))
      const once = read(notice)
      assert.ok(once.includes(`## ${blueprint.id}`))
      assert.ok(once.includes("MIT License"))
      assert.ok(once.includes(pin))
      syncCamp(repo, camp, template)
      assert.deepEqual(JSON.parse(read(join(desktop, "args.json"))), [repo, template])
      assert.equal(read(notice), once)
      writeFileSync(fixture, expected.replace(commit, "old"))
      assert.throws(sync, /notice/)
      writeFileSync(fixture, expected)
      writeFileSync(script, copy + 'writeFileSync("plugins/smore-linkedin/init.ts", "export const changed = true", { mode: 0o600 })\n')
      assert.throws(sync, /differ/)
      writeFileSync(script, copy)
      const ignored = join(repo, "gui/ignored.ts")
      writeFileSync(join(repo, ".git/info/exclude"), "gui/ignored.ts\n")
      writeFileSync(ignored, "export const test = true\n")
      assert.throws(sync, /Commit/)
      rmSync(ignored)
      const link = join(temp, "elsewhere")
      linkSync(join(target, "init.ts"), link)
      assert.throws(sync, /Review/)
      rmSync(link)
      mkdirSync(join(repo, "gui/node_modules"))
      assert.throws(sync, /dependency/)
      rmSync(join(repo, "gui/node_modules"), { recursive: true })
      writeFileSync(join(repo, "gui/init.ts"), "// refused")
      assert.throws(sync, /comment/)
      writeFileSync(join(repo, "gui/init.ts"), "export const changed = true\n")
      assert.throws(sync, /Commit/)
    } finally { rmSync(temp, { recursive: true, force: true }) }
  })
}

async function confirmDispatch(f: Desktop, action: string, timing: string, unchanged: boolean, change: () => void) {
  const tool = await reviewAction(f, action)
  const prior = existsSync(f.path("queue")) ? f.queue() : blank()
  const state = (q: Queue) => (q.replies[0]?.receipt ?? q.cards[0] ?? q.activations[0])?.state
  if (action === "reply") {
    const receipt = { reply_id: "reply", run_id: "approved" }
    f.responses[tool] = () => receipt
    f.responses.smore_get_linkedin_reply = () => ({ ...receipt, delivery: "sent",
      conversation_urn: "urn:li:conversation:sam", expected_inbound_urn: "incoming" })
  } else if (action === "enrollment") {
    f.responses[tool] = () => ({ campaign_id: "campaign", revision: 5, batch_id: "batch", batch_enrollment_id: "added",
      added_row_ids: [prior.cards[0].row_id], already_present_row_ids: [], conflicting_row_ids: [], blocked_row_ids: [] })
  }
  const lock = gate(), token = gate()
  const auth = timing === "OAuth renewal" ? renewOn(f, tool, () => token.wait) : undefined
  const service = f.ctx.GetService("Process")
  const run = service.RunAsync
  let held = false
  Object.assign(service, { async RunAsync(spec: ProcessSpec) {
    const result = await run(spec)
    if (!held && JSON.parse(spec.stdin!).updates?.[0]?.name === "queue" && state(f.queue()) === "checking") {
      held = true
      await lock.wait
    }
    return result
  } })
  const start = f.calls.length
  let request: unknown
  try {
    await f.press("confirm")
    assert.ok(held)
    const checks = f.calls.slice(start).map(c => c.json.params.name)
    assert.ok(checks.includes("smore_list_linkedin_connections"))
    if (action === "reply") assert.ok(checks.includes("smore_list_linkedin_conversations"))
    const saved = f.queue()
    assert.equal(state(saved), "checking")
    const reply = saved.replies[0]
    request = reply ? { ...reply.args, idempotency_key: reply.key } : saved.enrollments[0]?.request ?? saved.activations[0].request
    if (auth) {
      assert.equal(auth.attempts.length, 0)
      lock.release()
      await flush()
      assert.equal(auth.renewals(), 1)
      assert.equal(auth.attempts.length, 1)
      assert.deepEqual(auth.attempts[0].json.params.arguments, request)
      assert.deepEqual(f.queue(), saved)
    }
    assert.deepEqual(f.sent(tool), [])
    change()
  } finally { lock.release(); token.release(); await flush() }
  if (auth) {
    assert.equal(auth.renewals(), 1)
    assert.equal(auth.attempts.length, unchanged ? 2 : 1)
    if (unchanged) assert.deepEqual(auth.attempts[1].json, auth.attempts[0].json)
    if (action !== "sequence") for (const attempt of auth.attempts) {
      assert.equal(attempt.headers?.["Idempotency-Key"], attempt.json.params.arguments.idempotency_key)
    }
  }
  assert.deepEqual(f.sent(tool), unchanged ? [request] : [])
  if (unchanged) assert.equal(state(f.queue()), action === "reply" ? "sent" : action === "enrollment" ? "enrolled" : "applied")
  else {
    assert.deepEqual(f.dispatched, [])
    assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    assert.deepEqual(f.queue(), prior)
  }
  return tool
}

for (const timing of ["initial lock", "OAuth renewal"]) {
  for (const action of ["sequence", "enrollment", "reply"]) for (const change of ["replacement", "disconnected", "renamed", "unchanged"]) {
    test(`Approval dispatch ${action === "sequence" ? "activation" : action} during ${timing}: ${change} sender`, () => windowTest(async f => {
      const list = "smore_list_linkedin_connections"
      const original = f.responses[list]
      const sender = { ...f.sender }
      if (change === "replacement") sender.member_urn = "urn:li:fsd_profile:replacement"
      if (change === "disconnected") sender.status = "disconnected"
      if (change === "renamed") sender.display_name = "Morgan Pat"
      let checked = false
      const tool = await confirmDispatch(f, action, timing, change === "unchanged", () => {
        f.responses[list] = () => { checked = true; return { connections: [sender] } }
      })
      assert.ok(checked)
      if (change === "unchanged") return
      if (action === "reply") assert.equal(f.control("reply:input").editor!.Text(), "Monday works.")
      f.responses[list] = original
      await f.press("reload")
      if (action === "reply") await reviewSam(f)
      else {
        await f.press("tab", "Outreach")
        await f.press(action === "sequence" ? "sequence:8" : "batch")
      }
      await f.press("cancel")
      assert.deepEqual(f.sent(tool), [])
    }))
  }

  for (const change of ["same URN edit", "send_unknown", "unchanged"]) {
    test(`Reply dispatch during ${timing}: ${change} on a later page`, () => windowTest(async f => {
      const list = "smore_list_linkedin_conversations"
      const original = f.responses[list]
      const row = (original({}) as { items: { last_message: object }[] }).items[0]
      const edited = { ...row.last_message, body: "Only Tuesday is possible." }
      const pending = [{ kind: "reply", state: "send_unknown", body: "Sent elsewhere", queued_at: "2026-01-08T10:00:00Z" }]
      const latest = change === "same URN edit" ? { ...row, last_message: edited } : change === "send_unknown" ? { ...row, pending } : row
      let checked = false
      const tool = await confirmDispatch(f, "reply", timing, change === "unchanged", () => {
        f.responses[list] = ({ cursor }) => {
          if (!cursor) return { items: [], next_cursor: "latest" }
          checked = cursor === "latest"
          return { items: [latest] }
        }
        if (change === "same URN edit") f.responses.smore_get_linkedin_conversation = () => ({ items: [edited], inbox_complete: true })
      })
      assert.ok(checked)
      if (change === "unchanged") return
      assert.ok(!f.tree().some(w => w.key === "reply" && !w.disabled))
      if (change === "send_unknown") {
        assert.match(f.words(), /uncertain delivery/)
        f.responses[list] = original
      }
      await f.press("refresh")
      const editor = f.control("reply:input").editor!
      assert.equal(editor.Text(), change === "send_unknown" ? "Monday works." : "")
      if (change === "same URN edit") editor.SetText("Tuesday works.")
      await f.press("reply")
      await f.press("cancel")
      assert.deepEqual(f.sent(tool), [])
    }))
  }
}

for (const order of ["first", "last"]) {
  test(`Reply dispatch rejects duplicate pages before locking with the same URN edited ${order}`, () => windowTest(async f => {
    const list = "smore_list_linkedin_conversations"
    const original = f.responses[list]
    const row = (original({}) as { items: { last_message: object }[] }).items[0]
    const edited = { ...row, last_message: { ...row.last_message, body: "Only Tuesday is possible." } }
    await reviewSam(f)
    f.responses[list] = ({ cursor }) => cursor === "next" ? { items: [order === "first" ? row : edited] } :
      { items: [order === "first" ? edited : row], next_cursor: "next" }
    await f.press("confirm")
    assert.ok(f.sent(list).some(args => args.cursor === "next"))
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
    assert.equal(existsSync(f.path("queue")), false)
    f.responses[list] = original
    await f.press("refresh")
    assert.equal(f.control("reply:input").editor!.Text(), "Monday works.")
  }))
}

for (const [status, state, detail] of [
  ["active", "applied", /sequence is active/],
  ["paused", "blocked", /paused/],
  ["unavailable", "checking", /uncertain/],
  ["off", "blocked", /no sequence/],
] as const) {
  test(`Sequence reconnect ignores a late off answer from A until B is checked: ${status}`, () => windowTest(async f => {
    const apply = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    const off = f.responses[lookup]
    const offline = () => { throw new Error("Offline") }
    f.responses[apply] = () => ({ defaults_revision: 8, results: [{ account_id, sender_urn, result: "conflict", revision: 0 }] })
    f.responses[lookup] = offline
    await f.press("confirm")
    const [prior] = f.queue().activations
    assert.deepEqual([prior.state, prior.conflictRevision, prior.restage], ["checking", 0, undefined])
    const connection_id = "replacement"
    const pending = gate()
    f.responses[lookup] = async args => { await pending.wait; return off(args) }
    try {
      await f.press("check")
      assert.deepEqual(f.sent(lookup), [{ connection_id: account_id }, { connection_id: account_id }])
      f.responses[lookup] = offline
      await replaceConnection(f, connection_id, false)
      await f.press("tab", "Outreach")
    } finally { pending.release(); await flush() }
    const preview = () => f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })
    const stage = () => f.turn("ollie_stage_sequence", { connection_id, defaults_revision: 8 })
    assert.ok((await preview()).ok)
    assert.equal((await stage()).error, "revision_conflict")
    assert.deepEqual(f.queue().activations, [prior])
    assert.match(f.words(), /Checking activation/)
    if (status !== "unavailable") f.responses[lookup] = () => ({
      account_id: connection_id, sender_urn, status, revision: status === "off" ? 0 : 1,
      defaults_revision: status === "off" ? null : 8, defaults_current_revision: 8, inherits: true, exceptions: null,
    })
    const reads = f.sent(lookup).length
    await f.press("check")
    assert.deepEqual(f.sent(lookup).slice(reads), [{ connection_id }])
    const [saved] = f.queue().activations
    assert.deepEqual([saved.key, saved.request, saved.review], [prior.key, prior.request, prior.review])
    assert.equal(saved.state, state)
    assert.match(saved.detail, detail)
    assert.equal(saved.conflictRevision, status === "unavailable" ? 0 : undefined)
    assert.equal(saved.restage, status === "off" ? true : undefined)
    await f.press("tab-All")
    assert.ok(f.words().includes(saved.detail))
    if (status !== "off") assert.equal((await stage()).error, "revision_conflict")
    await reopenPeer(f)
    assert.deepEqual(f.queue().activations, [saved])
    assert.ok((await preview()).ok)
    const retry = await stage()
    if (status === "off") {
      assert.deepEqual(retry.value, { staged: true, defaults_revision: 8 })
      assert.deepEqual(f.queue().activations.filter(a => a.state === "new").map(a => a.sender), [connection_id])
      await f.press("tab", "Outreach")
      await f.press("sequence:8")
      await f.press("cancel")
    } else assert.equal(retry.error, "revision_conflict")
    assert.deepEqual(f.sent(apply), [prior.request])
  }))
}

for (const status of ["active", "paused", "unavailable", "off", "wrong connection", "newer revision"]) {
  test(`Sequence reconnect rechecks earlier off evidence on the new connection: ${status}`, () => windowTest(async f => {
    const apply = await reviewAction(f, "sequence")
    const lookup = "smore_get_linkedin_account_automation"
    const { connection_id: account_id, member_urn: sender_urn } = f.sender
    f.responses[apply] = () => ({ defaults_revision: 8, results: [{ account_id, sender_urn, result: "conflict", revision: 0 }] })
    await f.press("confirm")
    const [prior] = f.queue().activations
    assert.equal(prior.restage, true)
    const connection_id = "replacement"
    const pending = gate()
    f.responses[lookup] = async () => {
      await pending.wait
      if (status === "unavailable") throw new Error("Offline")
      const active = status === "active" || status === "paused"
      return { account_id: status === "wrong connection" ? account_id : connection_id, sender_urn,
        status: active ? status : "off", revision: active ? 2 : 0, defaults_revision: active ? 8 : null,
        defaults_current_revision: status === "newer revision" ? 9 : 8, inherits: true, exceptions: null }
    }
    const preview = () => f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })
    const stage = () => f.turn("ollie_stage_sequence", { connection_id, defaults_revision: 8 })
    try {
      await replaceConnection(f, connection_id, false)
      assert.ok((await preview()).ok)
      assert.equal((await stage()).error, "revision_conflict")
      assert.deepEqual(f.sent(lookup).at(-1), { connection_id })
    } finally { pending.release(); await flush() }
    const [saved] = f.queue().activations
    assert.deepEqual([saved.key, saved.review, saved.request], [prior.key, prior.review, prior.request])
    assert.equal(saved.state, status === "active" ? "applied" : ["off", "paused"].includes(status) ? "blocked" : "checking")
    assert.equal(saved.restage, status === "off" ? true : undefined)
    await reopenPeer(f)
    assert.ok((await preview()).ok)
    assert.equal((await stage()).ok, status === "off")
    assert.deepEqual(f.sent(apply), [prior.request])
  }))
}

for (const [history, state, revision, allowed] of [
  ["applied", "applied", 8, false],
  ["saved paused", "blocked", 8, false],
  ["checking", "checking", 8, false],
  ["different member", "applied", 8, true],
  ["temporary refusal", "blocked", 8, true],
  ["newer card", "applied", 9, true],
  ["older card", "applied", 7, false],
] as const) {
  const orders = ["applied", "saved paused"].includes(history) ? ["A first", "B first", "at lock"] : ["B first"]
  for (const order of orders) test(`Sequence history on A with a new card on B: ${history}, ${order}`, () => windowTest(async f => {
    const apply = await reviewAction(f, "sequence")
    const [card] = f.queue().activations
    if (history === "checking") f.responses[apply] = () => { throw new Error("Offline") }
    if (history === "saved paused") f.responses[apply] = () => ({ defaults_revision: 8,
      results: [{ account_id: f.sender.connection_id, sender_urn: f.sender.member_urn, result: "paused" }] })
    if (history === "temporary refusal") f.refusals.set(apply, "outside_window")
    await f.press("confirm")
    f.refusals.delete(apply)
    const saved = f.queue()
    const [prior] = saved.activations
    assert.equal(prior.state, state)
    assert.equal(prior.restage, history === "temporary refusal" ? true : undefined)
    card.sender = card.review.sender.connection_id = "replacement"
    if (history === "different member") {
      card.review.sender.member_urn = f.sender.member_urn = f.policy.sender_urn = "urn:li:fsd_profile:other"
      f.responses.smore_list_linkedin_conversations = () => ({ items: [] })
    }
    card.revision = card.review.defaults_revision = f.defaults.revision = revision
    const request = { defaults_revision: revision, account_ids: [card.sender] }
    f.responses[apply] = () => ({ defaults_revision: revision,
      results: [{ account_id: card.sender, sender_urn: card.review.sender.member_urn, result: "activated", revision: 9 }] })
    saved.activations = order === "A first" ? [prior, card] : [card, prior]
    assert.ok(validFile(saved, "queue", citedSignal))
    const save = (queue: Queue) => writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: queue } }))
    const late = order === "at lock"
    save(late ? { ...blank(), activations: [card] } : saved)
    await replaceConnection(f, card.sender, true)
    await f.press("tab", "Outreach")
    await f.press("tab-All")
    if (!late && history !== "different member") assert.ok(f.words().includes(prior.detail))
    assert.deepEqual(f.sent(apply), [prior.request])
    const button = `sequence:${revision}`
    if (allowed || late || f.tree().some(w => w.key === button && !w.disabled)) await f.press(button)
    if (late) save(saved)
    if (allowed || late || f.tree().some(w => w.key === "confirm" && !w.disabled)) await f.press("confirm")
    assert.deepEqual(f.sent(apply), allowed ? [prior.request, request] : [prior.request])
    const after = f.queue().activations
    assert.deepEqual(after.find(a => a.key === prior.key), prior)
    if (allowed) assert.equal(after.find(a => a.sender === card.sender)?.state, "applied")
    else assert.deepEqual(after.filter(a => a.key), [prior])
    if (late) {
      const { lockActivation } = await import("../gui/core/queue.ts")
      const latest = f.queue()
      assert.throws(() => lockActivation(latest, card, "li:second-approval", request), /approval/)
      assert.deepEqual(latest, saved)
    }
  }))
}

for (const stage of ["before", "renewing", "returning"]) for (const change of ["new inbound", "edited", "same", "send_unknown"]) {
  test(`Mark done ${stage} with ${change}`, () => windowTest(async f => {
    const hourly = await hourlyTick(f)
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
    const mark = "smore_mark_linkedin_conversation"
    const list = "smore_list_linkedin_conversations"
    const row = (f.responses[list]({}) as { items: { last_message: { urn: string; body: string } }[] }).items[0]
    const unknown = change === "send_unknown"
    const newer = change === "same" || unknown ? row.last_message : { ...row.last_message,
      urn: change === "edited" ? row.last_message.urn : "inbound-two", body: "Can we change the time?" }
    const pending = gate()
    let held = false
    const hold = async () => { held = true; await pending.wait }
    const renewal = stage === "renewing" ? renewOn(f, mark, hold) : undefined
    const answer = f.responses[mark]
    if (stage === "returning") f.responses[mark] = async args => { await hold(); return answer(args) }
    try {
      if (stage !== "before") await f.press("mark:done")
      assert.equal(held, stage !== "before")
      const delivery = [{ kind: "reply", body: "Elsewhere", state: "send_unknown", queued_at: "2026-01-08T10:00:00Z" }]
      f.responses[list] = () => ({ items: [{ ...row, last_message: newer, ...(unknown && { pending: delivery }) }] })
      await hourly()
      assert.equal(f.badges.at(-1), 1)
      if (stage === "before") await f.press("mark:done")
    } finally { pending.release(); await flush() }
    const same = change === "same"
    assert.equal(f.sent(mark).length, Number(same || stage === "returning"))
    if (renewal) assert.equal(renewal.attempts.length, same ? 2 : 1)
    assert.equal(f.badges.at(-1), same ? 0 : 1)
    if (unknown) {
      assert.match(f.words(), /uncertain delivery/)
      assert.equal(f.tree().some(w => w.key === "reply:input"), false)
    }
    await f.press("back")
    if (same) await f.press("tab-All")
    assert.ok(f.words().includes(newer.body))
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

for (const change of ["same", "edited", "attachment", "sender", "time"]) {
  test(`Thread overlap with ${change} on the second page`, () => windowTest(async f => {
    const tool = "smore_get_linkedin_conversation"
    const original = (f.responses[tool]({}) as { items: object[] }).items[0]
    const differences = { same: {}, edited: { body: "Edited question." }, attachment: { has_attachment: true },
      sender: { sender_urn: "another" }, time: { sent_at: "2026-01-03T10:00:00Z" } }
    const second = { ...original, ...differences[change as keyof typeof differences] }
    f.responses[tool] = ({ cursor }) => cursor ? { items: [second] } : { items: [original], next_cursor: "more" }
    await f.press("tab", "Inbox")
    await f.press(JSON.stringify([f.sender.member_urn, "urn:li:conversation:sam", ""]))
    assert.equal(f.sent(tool).length, 2)
    assert.equal(f.tree().some(w => w.key === "reply:input"), change === "same")
    assert.deepEqual(f.sent("smore_submit_linkedin_message"), [])
  }))
}

function previewRecovery(f: Desktop) {
  const preview = "smore_preview_linkedin_template"
  const person = { name: "after_accept", person_id: f.person_id }
  const other = { ...person, person_id: "00000000-1111-2222-3333-555555555555" }
  const stage = "ollie_stage_sequence"
  const args = { connection_id: f.sender.connection_id, defaults_revision: f.defaults.revision }
  return { preview, person, other, stage, args }
}

for (const held of ["saved preview", "step preview", "queue"]) for (const newer of ["refusal", "another person"]) {
  test(`Preview recovery late ${held} after ${newer}`, () => windowTest(async f => {
    const { preview, person, other, stage, args } = previewRecovery(f)
    const receipt = held === "queue" ? await olderReceipt(f) : undefined
    const pause = gate()
    const original = f.responses[preview]
    if (held !== "saved preview") assert.ok((await f.turn(preview, person)).ok)
    let waiting = false
    f.responses[preview] = async input => {
      if (!receipt && input.person_id === person.person_id) { waiting = true; await pause.wait }
      return original(input)
    }
    let id = ""
    try {
      receipt?.polling.release()
      await flush()
      id = held === "saved preview" ? f.start(preview, person) : f.start(stage, args)
      await flush()
      assert.ok(receipt ? receipt.held() && f.sent(preview).length === 1 + f.defaults.steps.length : waiting)
      assert.equal(f.peer().take(id), null)
      if (newer === "refusal") f.refusals.set(preview, "not_found")
      const latest = await f.turn(preview, other)
      f.refusals.delete(preview)
      if (newer === "refusal") assert.equal(latest.error, "not_found")
      else assert.equal(latest.value.person_id, other.person_id)
    } finally { pause.release(); receipt?.saving.release(); await flush() }
    const late = JSON.parse(f.peer().take(id)!)
    if (held === "saved preview") assert.equal(late.value.person_id, person.person_id)
    else assert.equal(late.error, "revision_conflict")
    assert.deepEqual(existsSync(f.path("queue")) ? f.queue().activations : [], [])
    const result = await f.turn(stage, args)
    if (newer === "refusal") assert.equal(result.error, "revision_conflict")
    else {
      assert.ok(result.ok)
      assert.deepEqual(f.queue().activations.map(a => a.review.person_id), [other.person_id])
    }
    assert.deepEqual(f.dispatched, [])
  }))
}

test("Preview recovery concurrent stages keep the newer rendering for the same person", () => windowTest(async f => {
  const { preview, person, stage, args } = previewRecovery(f)
  assert.ok((await f.turn(preview, person)).ok)
  const original = f.responses[preview]
  const pause = gate()
  let held = false
  f.responses[preview] = async input => {
    const result = original(input) as object
    if (input.name !== person.name) return result
    if (held) return { ...result, text: "Hello Samantha" }
    held = true
    await pause.wait
    return result
  }
  const late = f.start(stage, args)
  try {
    await flush()
    assert.ok(held)
    assert.ok((await f.turn(stage, args)).ok)
  } finally { pause.release(); await flush() }
  assert.equal(JSON.parse(f.peer().take(late)!).error, "revision_conflict")
  assert.deepEqual(f.queue().activations.map(a => a.review.previews.after_accept), ["Hello Samantha"])
  assert.deepEqual(f.dispatched, [])
}))

for (const change of ["corrected name", "different person"]) {
  test(`Preview recovery ${change} replaces only a new card and invalidates its open confirmation`, () => windowTest(async f => {
    const apply = await reviewAction(f, "sequence")
    const { preview, person, other, stage, args } = previewRecovery(f)
    const before = f.queue()
    const next = change === "corrected name" ? person : other
    const original = f.responses[preview]
    if (next === person) f.responses[preview] = input => {
      const answer = original(input) as { text: string }
      return { ...answer, text: answer.text.replace("Sam", "Samantha") }
    }
    assert.equal((await f.turn(stage, args)).error, "revision_conflict")
    assert.ok((await f.turn(preview, next)).ok)
    f.defaults.after_accept_delay_seconds++
    assert.equal((await f.turn(stage, args)).error, "revision_conflict")
    assert.deepEqual(f.queue(), before)
    f.defaults.after_accept_delay_seconds--
    assert.ok((await f.turn(stage, args)).ok)
    const saved = f.queue()
    const [card] = saved.activations
    assert.equal(saved.activations.length, 1)
    assert.equal(card.state, "new")
    assert.equal(card.review.person_id, next.person_id)
    assert.equal(card.review.previews.after_accept, next === person ? "Hello Samantha" : "Hello Sam")
    assert.ok((await f.turn(preview, next)).ok)
    assert.equal((await f.turn(stage, args)).error, "revision_conflict")
    await f.press("confirm")
    assert.deepEqual(f.sent(apply), [])
    assert.deepEqual(f.queue(), saved)
    await f.press("sequence:8")
    assert.ok(f.words().includes(`Preview: ${card.review.previews.after_accept}`))
    const pause = gate()
    const activate = f.responses[apply]
    f.responses[apply] = async input => { await pause.wait; return activate(input) }
    try {
      await f.press("confirm")
      const checking = f.queue()
      assert.equal(checking.activations[0].state, "checking")
      assert.ok((await f.turn(preview, next === person ? other : person)).ok)
      assert.equal((await f.turn(stage, args)).error, "revision_conflict")
      assert.deepEqual(f.queue(), checking)
    } finally { pause.release(); await flush() }
    const applied = f.queue()
    assert.equal(applied.activations[0].state, "applied")
    assert.equal((await f.turn(stage, args)).error, "revision_conflict")
    assert.deepEqual(f.queue(), applied)
    assert.equal(f.sent(apply).length, 1)
  }))
}

for (const code of ["daily_limit", "outside_window"]) {
  test(`Restage lead after ${code} on the same member’s new connection requires fresh People and approval`, () => windowTest(async f => {
    const tool = await reviewAction(f, "enrollment")
    f.refusals.set(tool, code)
    await f.press("confirm")
    f.refusals.delete(tool)
    const saved = f.queue()
    const [prior] = saved.cards
    assert.equal(prior.state, "blocked")
    if (code === "outside_window") {
      delete prior.restage
      writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: saved } }))
    }
    await replaceConnection(f, "replacement", code === "outside_window")
    const campaign = f.responses.smore_list_linkedin_account_campaigns({}) as { items: object[] }
    f.responses.smore_list_linkedin_account_campaigns = () => ({ items: [{ ...campaign.items[0], connection_id: f.sender.connection_id }] })
    const people = f.responses.smore_list_linkedin_people
    f.responses.smore_list_linkedin_people = input => input.cursor ?
      { items: [{ linkedin_url: prior.profile_url, state: "invite_sent" }] } : people(input)
    assert.deepEqual((await stageSam(f)).value, { staged: 0, skipped: 1 })
    assert.deepEqual(f.queue(), saved)
    f.responses.smore_list_linkedin_people = people
    assert.deepEqual((await stageSam(f)).value, { staged: 1, skipped: 0 })
    assert.equal((await stageSam(f)).value.staged, 0)
    const next = f.queue().cards[1]
    assert.deepEqual([next.connection_id, next.state, next.key], ["replacement", "new", undefined])
    assert.notEqual(next.row_id, prior.row_id)
    assert.deepEqual(f.queue().enrollments, saved.enrollments)
    await f.press("tab", "Outreach")
    await f.press("batch")
    await f.press("cancel")
    assert.equal(f.sent(tool).length, 1)
    await f.press("batch")
    await f.press("confirm")
    const [, sent] = f.sent(tool)
    assert.equal(f.sent(tool).length, 2)
    assert.equal(sent.connection_id, "replacement")
    assert.notEqual(sent.idempotency_key, prior.key)
    assert.deepEqual(sent.rows.map((row: { row_id: string }) => row.row_id), [next.row_id])
    assert.deepEqual(f.queue().cards[0], prior)
    assert.deepEqual(f.queue().enrollments[0], saved.enrollments[0])
  }))
}

for (const reason of ["other member", "missing member", "missing connection", "checking", "unknown", "permanent", "conflicting row"]) {
  test(`Restage lead preserves ${reason} after reconnect`, () => windowTest(async f => {
    const tool = await reviewAction(f, "enrollment")
    if (reason !== "checking") f.refusals.set(tool, "daily_limit")
    await f.press("confirm")
    await replaceConnection(f, "replacement", false)
    const saved = f.queue()
    const [prior] = saved.cards
    const [entry] = saved.enrollments
    if (reason === "other member") entry.sender_urn = "urn:li:fsd_profile:other"
    if (reason === "missing member") Reflect.deleteProperty(entry, "sender_urn")
    if (reason === "missing connection") delete entry.request.connection_id
    if (reason === "unknown") prior.detail = "Unverified refusal."
    if (reason === "permanent") prior.detail = "A different message is already approved for this person."
    if (reason === "conflicting row") {
      const copy = { ...prior, row_id: "other", profile_url: prior.profile_url + "/" }
      delete copy.key
      delete copy.restage
      saved.cards.push({ ...copy, state: "skipped" })
    }
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions: { [f.session]: saved } }))
    await reopenPeer(f)
    const result = await stageSam(f)
    if (reason.startsWith("missing")) assert.equal(result.error, "connection_required")
    else assert.deepEqual(result.value, { staged: 0, skipped: 1 })
    assert.deepEqual(f.queue(), saved)
    assert.equal(f.sent(tool).length, 1)
  }))
}

async function rotateProfile(f: Desktop) {
  const peer = f.peer()
  f.changeAccount(null)
  await flush()
  assert.equal(peer.request("stale"), false)
  const profile = "verified-again"
  const secrets = f.ctx.GetService("Secrets")
  const read = secrets.GetAsync
  Object.assign(secrets, { async GetAsync(key: string) {
    const raw = await read(key)
    if (!raw) return null
    return JSON.stringify({ ...JSON.parse(raw), camp: JSON.stringify([profile, f.workspaceId]) })
  } })
  f.changeAccount({ workspaceId: f.workspaceId, profile })
  await flush()
  assert.equal(f.peer().profile, profile)
  assert.ok((await f.turn()).ok)
}

for (const kind of ["checking", "queued", "submitted", "sent", "blocked", "different anchor", "different member",
  "different conversation", "different workspace", "different folder", "different session", "new connection", "cold start",
  "member present", "matching member after reconnect"]) {
  const held = ["checking", "queued", "submitted", "sent", "new connection", "cold start", "member present", "matching member after reconnect"].includes(kind)
  const slot = (f: Desktop) => {
    const identity = JSON.parse(f.session)
    const index = ["different workspace", "different folder", "different session"].indexOf(kind)
    if (index >= 0) identity[index] += "-other"
    return JSON.stringify([...identity, kind === "cold start" ? "earlier-profile" : f.profile])
  }
  test(`Rotated profile safeguards a private reply: ${kind}`, () => windowTest(async f => {
    const tool = "smore_submit_linkedin_message"
    const conversation = "urn:li:conversation:sam"
    const args = { connection_id: f.sender.connection_id, conversation_urn: kind === "different conversation" ? "another" : conversation,
      expected_inbound_urn: kind === "different anchor" ? "previous" : "incoming", body: "Private historical text" }
    const state = kind === "different anchor" ? "sent" : ["checking", "blocked", "submitted", "sent"].includes(kind) ? kind : "queued"
    const prior = { ...blank(), replies: [{ key: "stored", args, receipt: { state, detail: "Private detail",
      ...(state !== "checking" && { receiptId: "private-reply", runId: "private-run" }) },
      ...(kind === "different member" && { sender_urn: "urn:li:fsd_profile:elsewhere" }),
      ...(["member present", "matching member after reconnect"].includes(kind) && { sender_urn: f.sender.member_urn }) }] }
    const path = f.path("queue")
    writeFileSync(path, JSON.stringify({ version: 1, sessions: { [slot(f)]: prior } }))
    if (kind === "cold start") await reopenPeer(f)
    else await rotateProfile(f)
    if (kind === "new connection" || kind === "matching member after reconnect") await replaceConnection(f, "replacement", false)
    for (let i = 0; i < 2; i++) {
      if (i) await reopenPeer(f)
      await f.press("tab", "Inbox")
      await f.press(JSON.stringify([f.sender.member_urn, conversation, ""]))
      assert.doesNotMatch(f.words(), /Private|private-reply|private-run/)
      const editor = f.tree().find(w => w.key === "reply:input")?.editor
      if (editor) {
        editor.SetText("New text")
        await f.press("reply")
        await f.press(held ? "confirm" : "cancel")
      }
      assert.deepEqual(f.sent(tool), [])
      assert.equal(!!editor, !held)
      assert.equal(f.tree().some(w => w.key === "dictate"), !held)
      if (held) assert.match(f.words(), /Check delivery in S’more/)
      assert.equal((await stageSam(f)).value.staged, i === 0 ? 1 : 0)
      const file = JSON.parse(read(path)).sessions
      assert.deepEqual(file[slot(f)], prior)
      assert.deepEqual(file[f.session].replies, [])
      assert.deepEqual(f.sent("smore_get_linkedin_reply"), [])
    }
  }, false, f => [slot(f), f.session]))
}

for (const outcome of ["checking", "applied", "saved paused", "different member"]) {
  test(`Rotated profile safeguards a private sequence: ${outcome}`, () => windowTest(async f => {
    const tool = await reviewAction(f, "sequence")
    const [card] = f.queue().activations
    if (outcome !== "applied") f.responses[tool] = () => { throw new Error("Missing acknowledgement") }
    await f.press("confirm")
    const prior = f.queue()
    const [approval] = prior.activations
    if (outcome === "saved paused") approval.state = "blocked"
    if (outcome === "different member") approval.review.sender.member_urn = "other"
    approval.review.previews.after_accept = "Private preview"
    approval.detail = "Private result"
    const sessions = { [oldSession(f)]: prior, [f.session]: { ...blank(), activations: [card] } }
    writeFileSync(f.path("queue"), JSON.stringify({ version: 1, sessions }))
    await rotateProfile(f)
    const lookup = "smore_get_linkedin_account_automation"
    const count = f.sent(lookup).length
    for (let i = 0; i < 2; i++) {
      if (i) await reopenPeer(f)
      await f.press("tab", "Outreach")
      await f.press("tab-All")
      assert.doesNotMatch(f.words(), /Private/)
      if (f.tree().some(w => w.key === "sequence:8" && !w.disabled)) {
        await f.press("sequence:8")
        await f.press(outcome === "different member" ? "cancel" : "confirm")
      }
      assert.equal(f.sent(tool).length, 1)
      assert.equal(f.tree().some(w => w.key === "sequence:8"), outcome === "different member")
      assert.ok((await f.turn("smore_preview_linkedin_template", { name: "after_accept", person_id: f.person_id })).ok)
      f.defaults.revision = outcome === "checking" ? 9 : 8
      const stage = await f.turn("ollie_stage_sequence", { connection_id: f.sender.connection_id, defaults_revision: f.defaults.revision })
      assert.equal(stage.error, "revision_conflict")
      assert.equal((await stageSam(f)).value.staged, i === 0 ? 1 : 0)
      assert.deepEqual(JSON.parse(read(f.path("queue"))).sessions[oldSession(f)], prior)
      assert.equal(f.sent(lookup).length, count)
    }
  }, false, f => [oldSession(f), f.session]))
}

import { Grant } from "../gui/core/grant.ts"

async function grantWindows(signals = false) {
  const f = desktop("grant-windows", false)
  const key = `smore.oauth.${blueprint.id}`
  const original = f.ctx.GetService("Secrets").GetAsync
  let saved = await original(key)
  const events: string[] = []
  const pauses = new Map<string, ReturnType<typeof gate>>()
  function hold(name: string) {
    const pause = gate()
    pauses.set(name, pause)
    return pause.release
  }
  async function step(name: string) {
    events.push(name)
    await pauses.get(name)?.wait
  }
  const options = { stale: false, locked: false }
  const secrets: SecretsService = {
    Available: () => !options.locked,
    async GetAsync(name) {
      const snapshot = options.stale ? await original(name) : name === key ? saved : null
      await step("read")
      return snapshot
    },
    async SetAsync(name, value) {
      if (name !== key) return false
      await step("saving")
      saved = value
      events.push("saved")
      return true
    },
    async DeleteAsync(name) {
      await step("deleting")
      if (name !== key || !saved) return false
      saved = null
      events.push("deleted")
      return true
    },
  }
  const request = { jsonrpc: "2.0", id: 17, method: "tools/call",
    params: { name: "smore_submit_linkedin_message", arguments: { idempotency_key: "approval-17" } } } as const
  const operation = { request, key: request.params.arguments.idempotency_key }
  const attempts: { request: unknown; key?: string }[] = []
  const response = (status: number, json?: object): HttpResponse =>
    ({ ok: status === 200, status, json, headers: {}, text: json ? JSON.stringify(json) : "" })
  const http: HttpService = { async FetchAsync(req: HttpRequest) {
    if (req.url.endsWith("/oauth/register")) return response(200, { client_id: "new-consent" })
    if (req.url.endsWith("/.well-known/oauth-authorization-server")) {
      events.push("unavailable")
      return response(503)
    }
    if (req.url.endsWith("/oauth/token")) {
      const renewing = req.body?.includes("grant_type=refresh_token")
      const suffix = renewing ? "-renewed" : "-approved"
      await step(renewing ? "renewing" : "authorizing")
      return response(200, { resource: f.resource, token_type: "Bearer", scope: blueprint.scopes.join(" "),
        access_token: f.access + suffix, refresh_token: f.refresh + suffix })
    }
    if (req.url !== f.resource) throw new Error("Unexpected request")
    attempts.push({ request: structuredClone(req.json), key: req.headers?.["Idempotency-Key"] })
    if (attempts.length === 1) return response(401)
    await step("receipt")
    return response(200, { id: req.json.id, jsonrpc: "2.0", result: { reply_id: "approved" } })
  } }
  const memory = f.ctx.GetService("Store")
  const listeners = new Map<string, Set<() => void>>()
  const state = "s".repeat(43)
  let redraws = 0
  const open = () => Grant(blueprint, { ...secrets }, { ...http }, () => ({
    ready: Promise.resolve({ state, port: 41234, challenge: "c".repeat(43), verifier: "v".repeat(43) }), stop() {},
  }),
    url => f.links.push(url), () => { redraws++ }, () => ({ profile: f.profile, workspaceId: f.workspaceId }), undefined, {
      Memory<T>(name: string, initial: T) {
        const cell = memory.Memory(name, initial)
        const callbacks = listeners.get(name) ?? new Set<() => void>()
        listeners.set(name, callbacks)
        if (signals) Object.assign(cell, { Changed: {
          Connect(fn: () => void) { callbacks.add(fn); return { Disconnect: () => callbacks.delete(fn) } },
          Wait() {
            return new Promise<T>(resolve => {
              const resume = () => { callbacks.delete(resume); resolve(cell.Get()) }
              callbacks.add(resume)
            })
          },
        } })
        return { ...cell, Get: () => structuredClone(cell.Get()), Set(value: T) {
          const text = JSON.stringify([name, value])
          assert.ok(!text.includes(f.access) && !text.includes(f.refresh))
          cell.Set(structuredClone(value))
          for (const fn of [...callbacks]) fn()
        } }
      },
    })
  const a = open(), b = open(), other = open()
  for (const auth of [a, b, other]) {
    await auth.restore()
    assert.equal(auth.phase, "ready")
  }
  events.length = 0
  redraws = 0
  const callback = `http://127.0.0.1:41234/callback?state=${state}&code=${"a".repeat(43)}`
  async function signIn() {
    await a.start()
    await a.accept(callback)
    await a.choose(f.workspaceId, async () => {})
    assert.equal(a.phase, "ready")
  }
  const post = (auth: typeof a, receipt?: true) => auth.post(request, operation.key, undefined,
    async retry => { if (retry) await step("retry") }, {
      receipt, start() { events.push("dispatch") }, unauthorized() { events.push("unauthorized") },
    })
  async function signedOut(...more: typeof a[]) {
    const count = attempts.length
    assert.ok(saved === null)
    assert.deepEqual(f.links, ["https://app.makesmores.com/app/settings/connections"])
    const fresh = open()
    await fresh.restore()
    for (const auth of [a, b, other, fresh, ...more]) {
      assert.equal((await post(auth)).status, 401)
      assert.equal(auth.phase, "signed_out")
      assert.equal(auth.workspace, "")
      assert.deepEqual(auth.scopes, [])
    }
    assert.equal(attempts.length, count)
  }
  return { a, b, other, open, post, operation, attempts, events, options, hold, signedOut, signIn, callback, redraws: () => redraws }
}

for (const first of ["deletion", "renewal"]) {
  test(`Window sign-out during renewal: ${first} finishes first`, async () => {
    const f = await grantWindows()
    const renew = f.hold("renewing"), remove = f.hold("deleting")
    const pending = f.post(f.b)
    await flush()
    assert.deepEqual(f.events, ["dispatch", "unauthorized", "renewing"])
    const leaving = f.a.signOut()
    try {
      await flush()
      assert.equal(f.events.at(-1), "deleting")
      if (first === "deletion") {
        remove()
        await leaving
        assert.equal(f.events.at(-1), "unavailable")
      } else {
        renew()
        assert.equal((await pending).status, 401)
        assert.equal(f.events.at(-1), "deleting")
      }
    } finally { renew(); remove() }
    await leaving
    assert.equal((await pending).status, 401)
    assert.match(f.a.message, /revoke/)
    assert.deepEqual(f.events, ["dispatch", "unauthorized", "renewing", "deleting", "deleted", "unavailable"])
    assert.deepEqual(f.attempts, [f.operation])
    await f.signedOut()
  })
}

for (const signals of [false, true]) {
  test(`Window sign-out during SetAsync ${signals ? "with" : "without"} store notifications`, async () => {
    const f = await grantWindows(signals)
    const release = f.hold("saving")
    const pending = f.post(f.b)
    await flush()
    assert.equal(f.events.at(-1), "saving")
    const revision = f.other.revision
    const leaving = f.a.signOut()
    try {
      await flush()
      assert.equal(f.events.at(-1), "saving")
      if (signals) assert.equal(f.redraws(), 3)
      assert.equal((await f.post(f.other)).status, 401)
      assert.notEqual(f.other.revision, revision)
      const fresh = f.open()
      await fresh.restore()
      assert.equal(fresh.phase, "signed_out")
    } finally { release() }
    await leaving
    assert.equal((await pending).status, 401)
    assert.deepEqual(f.events, ["dispatch", "unauthorized", "renewing", "saving", "saved", "deleting", "deleted", "unavailable"])
    assert.deepEqual(f.attempts, [f.operation])
    await f.signedOut()
  })
}

test("Window sign-out rejects a stale read and stays in effect through a failed deletion", async () => {
  const f = await grantWindows()
  const slow = f.open()
  const release = f.hold("read")
  const restoring = slow.restore()
  await flush()
  assert.deepEqual(f.events, ["read"])
  f.options.locked = true
  try { await f.a.signOut() } finally { release() }
  await restoring
  assert.equal(f.a.removalFailed, true)
  assert.match(f.a.message, /revoke/)
  f.options.locked = false
  assert.equal(slow.phase, "signed_out")
  const locked = f.open()
  await locked.restore()
  assert.equal(locked.phase, "signed_out")
  assert.equal((await f.post(f.other)).status, 401)
  await f.a.signOut()
  assert.equal(f.a.removalFailed, false)
  f.options.stale = true
  assert.deepEqual(f.attempts, [])
  await f.signedOut(slow, locked)
})

test("Window sign-out keeps a late renewal and stale keychain data out of a new sign-in", async () => {
  const f = await grantWindows()
  const release = f.hold("renewing")
  const pending = f.post(f.b)
  try {
    await flush()
    assert.equal(f.events.at(-1), "renewing")
    await f.a.signOut()
    await f.signIn()
  } finally { release() }
  assert.equal((await pending).status, 401)
  assert.deepEqual(f.attempts, [f.operation])
  assert.equal(f.events.filter(name => name === "saved").length, 2)
  const fresh = f.open()
  f.options.stale = true
  await fresh.restore()
  assert.equal(fresh.phase, "signed_out")
  f.options.stale = false
  await fresh.restore()
  assert.equal(fresh.phase, "ready")
  assert.equal(f.a.phase, "ready")
})

for (const stage of ["retry", "receipt", "complete"]) {
  test(`Window sign-out after renewal: ${stage}`, async () => {
    const f = await grantWindows()
    const release = f.hold(stage)
    const pending = f.post(f.b, true)
    try {
      if (stage === "complete") assert.equal((await pending).status, 200)
      else {
        await flush()
        assert.equal(f.events.at(-1), stage)
      }
      await f.a.signOut()
    } finally { release() }
    const result = await pending
    if (stage === "retry") {
      assert.equal(result.status, 401)
      assert.deepEqual(f.attempts, [f.operation])
    } else {
      assert.equal(result.status, 200)
      assert.deepEqual(result.json, { id: 17, jsonrpc: "2.0", result: { reply_id: "approved" } })
      assert.deepEqual(f.attempts, [f.operation, f.operation])
    }
    assert.equal(f.events.filter(name => name === "dispatch").length, f.attempts.length)
    assert.deepEqual(f.events.slice(-3), ["deleting", "deleted", "unavailable"])
    await f.signedOut()
  })
}

for (const stage of ["callback", "authorizing", "saving"]) {
  test(`Window sign-out invalidates an older sign-in during ${stage}`, async () => {
    const f = await grantWindows(true)
    const pending = f.open()
    await pending.start()
    assert.equal(pending.waiting, true)
    const release = f.hold(stage)
    const start = stage === "callback" ? undefined : pending.accept(f.callback)
    await flush()
    if (start) assert.equal(f.events.at(-1), stage)
    const logout = f.a.signOut()
    try {
      await flush()
      assert.equal(pending.waiting, false)
      assert.equal(pending.phase, "signed_out")
    } finally { release() }
    await Promise.all([start, logout])
    await pending.accept(f.callback)
    assert.equal(f.events.filter(name => name === "authorizing").length, Number(!!start))
    assert.equal(f.events.filter(name => name === "saved").length, Number(stage === "saving"))
    assert.equal(f.events.at(-1), "unavailable")
    assert.equal((await f.post(pending)).status, 401)
    const fresh = f.open()
    await fresh.restore()
    assert.equal(fresh.phase, "signed_out")
    assert.deepEqual(f.attempts, [])
  })
}

for (const action of ["reply", "enrollment", "sequence"]) for (const timing of ["confirmation", "renewal"]) {
  test(`Window sign-out cancels a second panel’s ${action} during ${timing}`, () => windowTest(async f => {
    const other = desktop(JSON.parse(f.session)[1], false)
    const setup = await loadPanel()
    Object.assign(other.ctx.GetService("Store"), { Memory: f.ctx.GetService("Store").Memory })
    Object.assign(other.ctx.GetService("Secrets"), f.ctx.GetService("Secrets"))
    setup(other.ctx)
    const slow = gate()
    try {
      await flush()
      other.route(false)
      await flush()
      await other.press("tab", "Settings")
      const tool = await reviewAction(f, action)
      const peer = f.peer(), confirm = f.control("confirm")
      const prior = existsSync(f.path("queue")) ? f.queue() : blank()
      const auth = timing === "renewal" ? renewOn(f, tool, () => slow.wait) : undefined
      if (auth) {
        await f.press("confirm")
        assert.equal(auth.attempts.length, 1)
        assert.equal(auth.renewals(), 1)
      }
      await other.press("signOut")
      assert.equal(f.removed(), true)
      assert.equal(peer.request("expired"), false)
      confirm.onPress!()
      slow.release()
      await flush()
      assert.ok(f.withdrawn())
      assert.equal(f.badges.at(-1), 0)
      assert.match(f.words(), /Sign in to S’more/)
      assert.doesNotMatch(f.words(), /Monday works|Hello Sam|Sam Lee/)
      assert.deepEqual(f.sent(tool), [])
      assert.deepEqual(existsSync(f.path("queue")) ? f.queue() : blank(), prior)
      if (auth) assert.equal(auth.attempts.length, 1)
    } finally { slow.release(); await flush(); other.dispose() }
  }))
}

import { Folder } from "../gui/core/ledger.ts"
import { LocalQueues, QueueStore, lockActivation, lockReply, lockRows, releaseUnsent, settleRows,
  type Edit, type Files } from "../gui/core/queue.ts"

const deferredArgs = { connection_id: "selected", conversation_urn: "thread-a", expected_inbound_urn: "inbound-a", body: "First reply." }
const deferredReceipt = { state: "queued" as const, receiptId: "receipt-a", runId: "run-a" }
const deferredRefusal = { state: "blocked" as const, detail: "Check your credits." }

function deferredReply() {
  const q = blank()
  lockReply(q, "a", deferredArgs, "member")
  return q
}

function secondConversation(q: Queue) {
  lockReply(q, "b", { ...deferredArgs, conversation_urn: "thread-b", expected_inbound_urn: "inbound-b", body: "Second reply." }, "member")
}

function deferredWindows(initial: Queue) {
  const directory = "/deferred"
  const f = desktop(directory, false)
  const owner = f.session
  const sibling = JSON.stringify([f.workspaceId, directory, "other"])
  const path = ".opencode/smore-linkedin-queue.json"
  const lock = (name: string): StoreValue<boolean> => f.ctx.GetService("Store").Memory(JSON.stringify([directory, name]), false)
  const foreign: Queue = JSON.parse(JSON.stringify(initial))
  lockReply(foreign, "private", { ...deferredArgs, conversation_urn: "private", body: "Only in the other session." }, "member")
  let text = JSON.stringify({ version: 1, sessions: { [owner]: initial, [sibling]: foreign } })
  const saved = (): Record<string, Queue> => JSON.parse(text).sessions
  const io = { writes: 0, merges: 0, lose: false, intervene: undefined as (() => Promise<void>) | undefined }
  const local = LocalQueues()
  async function open(session = owner, windows = local, current = () => true) {
    const disk = {
      async StatAsync(name: string) {
        assert.equal(name, path)
        return { exists: true, isDir: false, size: text.length, modified: 0 }
      },
      async ReadFileAsync() { return { text } },
      async WriteFileAsync(name: string, value: string | Uint8Array) {
        assert.equal(name, path)
        assert.equal(lock(path).Get(), true)
        text = String(value)
        io.writes++
        if (io.lose) { io.lose = false; throw new Error("Missing acknowledgement") }
        return { ok: true }
      },
    }
    const file = Folder<Files>(disk, blueprint.id, session, current, (v, k) => validFile(v, k, citedSignal), lock)
    async function write(q: Queue, verify?: () => void, merge?: (latest: Queue) => Queue) {
      if (merge && io.intervene) {
        const intervene = io.intervene
        io.intervene = undefined
        await intervene()
      }
      return file.write("queue", q, verify, merge && (latest => {
        assert.equal(lock(path).Get(), true)
        io.merges++
        return merge(latest)
      }))
    }
    const connection = windows(session, current, () => file.read("queue", blank()), write)
    const store = QueueStore(connection.save, current, () => {}, connection.finishSettlement)
    store.start(await connection.load())
    return store
  }
  async function defer(...edits: Edit[]) {
    let active = true
    const store = await open(owner, local, () => active)
    const response = gate()
    const pending = edits.map(edit => assert.rejects(store.reserve(async settle => {
      await response.wait
      await settle(edit)
    }), /Reload this workspace/))
    active = false
    response.release()
    await Promise.all(pending)
    assert.equal(io.writes, 0)
  }
  async function compete(edit: Edit = secondConversation) {
    const other = await open(owner, LocalQueues())
    await other.update(edit)
  }
  return { owner, sibling, foreign, saved, open, defer, compete, io, busy: lock(path) }
}

for (const outcome of ["accepted", "refused", "unsent", "uncertain", "delivered"]) {
  test(`Deferred settlement keeps the second conversation and isolates the original session: ${outcome}`, async () => {
    const initial = deferredReply()
    if (outcome === "delivered") initial.replies[0].receipt = { ...deferredReceipt, state: "submitted" }
    const f = deferredWindows(initial)
    const receipt = outcome === "refused" ? deferredRefusal : outcome === "delivered" ? { ...deferredReceipt, state: "sent" as const } :
      outcome === "uncertain" ? { state: "checking" as const, receiptId: "receipt-a", detail: "Check delivery." } : deferredReceipt
    await f.defer(q => {
      if (outcome === "unsent") releaseUnsent(q, "a")
      else q.replies[0].receipt = receipt
    })
    await f.compete()
    const second = f.saved()[f.owner].replies[0]
    assert.equal(second.key, "b")
    assert.deepEqual((await f.open(f.sibling)).value, f.foreign)
    assert.equal(f.io.writes, 1)
    const store = await f.open()
    const expected = { ...blank(), replies: [second, ...(outcome === "unsent" ? [] : [{ ...initial.replies[0], receipt }])] }
    assert.deepEqual(store.value, expected)
    assert.deepEqual(f.saved(), { [f.owner]: expected, [f.sibling]: f.foreign })
    assert.deepEqual((await f.open()).value, expected)
    assert.equal(f.io.merges, 1)
    assert.equal(f.io.writes, 2)
    await assert.rejects(store.update(secondConversation), /approval/)
    const again = () => store.update(q => lockReply(q, "again", deferredArgs, "member"))
    if (outcome === "unsent" || outcome === "refused") {
      await again()
      assert.deepEqual(f.saved()[f.owner].replies.slice(1), expected.replies)
    } else await assert.rejects(again(), /approval/)
  })
}

for (const change of ["body", "sender", "connection", "conversation", "anchor", "consent", "key", "removed",
    "checking", "queued", "submitted", "sent", "blocked"] as const) {
  test(`Deferred settlement leaves a replacement or newer decision intact: ${change}`, async () => {
    const f = deferredWindows(deferredReply())
    await f.defer(q => { q.replies[0].receipt = deferredReceipt })
    await f.compete(q => {
      const row = q.replies[0]
      switch (change) {
        case "body": row.args = { ...deferredArgs, body: "Edited reply." }; break
        case "sender": row.sender_urn = "another-member"; break
        case "connection": row.args = { ...deferredArgs, connection_id: "another" }; break
        case "conversation": row.args = { ...deferredArgs, conversation_urn: "changed" }; break
        case "anchor": row.args = { ...deferredArgs, expected_inbound_urn: "later" }; break
        case "consent": row.args = { ...deferredArgs, voice_confirmation: true }; break
        case "key": row.key = "replacement"; break
        case "removed": q.replies = []; break
        case "blocked": row.receipt = deferredRefusal; break
        default: row.receipt = { state: change, receiptId: "newer-receipt", runId: "newer-run" }
      }
      secondConversation(q)
    })
    const newer = f.saved()
    assert.deepEqual((await f.open()).value, newer[f.owner])
    assert.deepEqual(f.saved(), newer)
    assert.equal(f.io.writes, 1)
    await f.compete(q => { q.replies = [q.replies[0], deferredReply().replies[0]] })
    assert.deepEqual((await f.open()).value.replies[1], deferredReply().replies[0])
    assert.equal(f.io.writes, 2)
  })
}

test("Deferred settlement keeps a newer delivery check while recording an independent refusal", async () => {
  const initial = deferredReply()
  lockReply(initial, "prior", { ...deferredArgs, conversation_urn: "older", expected_inbound_urn: "",
    additional_message: true, anchor_message_urn: "outgoing" }, "member")
  const previous = { state: "queued" as const, receiptId: "older-receipt", runId: "older-run" }
  initial.replies[0].receipt = previous
  const f = deferredWindows(initial)
  await f.defer(q => { q.replies[1].receipt = deferredRefusal },
    q => { q.replies[0].receipt = { ...previous, state: "sent" } })
  await f.compete(q => {
    q.replies[0].receipt = { ...previous, state: "checking", detail: "Delivery is uncertain." }
    secondConversation(q)
  })
  const expected = f.saved()[f.owner]
  expected.replies[2].receipt = deferredRefusal
  assert.deepEqual((await f.open()).value, expected)
  assert.deepEqual(f.saved(), { [f.owner]: expected, [f.sibling]: f.foreign })
  assert.equal(f.io.writes, 2)
})

test("Deferred settlement survives writer contention, a stale read and a lost acknowledgement", async () => {
  const f = deferredWindows(deferredReply())
  await f.defer(q => { q.replies[0].receipt = deferredReceipt })
  f.busy.Set(true)
  try { await assert.rejects(f.open(), /Another window is saving/) }
  finally { f.busy.Set(false) }
  assert.equal(f.io.writes, 0)
  f.io.intervene = () => f.compete()
  await assert.rejects(f.open(), /Saved drafts changed/)
  assert.equal(f.io.writes, 1)
  const newer = f.saved()[f.owner]
  f.io.lose = true
  const recovered = await f.open()
  assert.equal(f.io.lose, false)
  newer.replies[1].receipt = deferredReceipt
  assert.deepEqual(recovered.value, newer)
  assert.deepEqual(f.saved()[f.owner], newer)
  assert.equal(f.io.writes, 2)
  assert.equal(f.busy.Get(), false)
  await recovered.settle(q => { q.replies[1].receipt = { ...deferredReceipt, state: "sent" } })
  assert.deepEqual((await f.open()).value.replies[1].receipt, { ...deferredReceipt, state: "sent" })
  assert.deepEqual(f.saved()[f.sibling], f.foreign)
  assert.equal(f.io.writes, 3)
})

for (const outcome of [deferredReceipt, deferredRefusal]) {
  test(`Deferred settlement recovers a foreground ${outcome.state} result after another window saves`, async () => {
    const f = deferredWindows(deferredReply())
    const store = await f.open()
    await f.compete()
    await assert.rejects(store.settle(q => { q.replies[0].receipt = outcome }), /Saved drafts changed/)
    assert.equal(store.available, false)
    const expected = f.saved()[f.owner]
    assert.equal(expected.replies[0].key, "b")
    expected.replies[1].receipt = outcome
    assert.deepEqual((await f.open()).value, expected)
    assert.deepEqual(f.saved(), { [f.owner]: expected, [f.sibling]: f.foreign })
    assert.equal(f.io.merges, 1)
  })
}

function deferredOutreach() {
  const f = desktop("/deferred", false)
  const { connection_id, member_urn } = f.sender
  const q = blank()
  q.cards = ["first", "second"].map(row_id => ({ ...f.lead, row_id, connection_id, state: "new" as const, detail: "",
    profile_url: `https://www.linkedin.com/in/${row_id}`, signal_type: "hiring", observed_at: "2026-01-02T03:04:05Z" }))
  lockRows(q, "batch", { connection_id, idempotency_key: "batch", account_campaign_id: "campaign", expected_revision: 4,
    rows: q.cards.map(({ row_id, profile_url, invitation_note, first_message }) => ({ row_id, profile_url, invitation_note, first_message })) }, member_urn)
  q.activations.push({ sender: connection_id, revision: 8, state: "new", detail: "",
    review: { sender: f.sender, defaults_revision: 8, person_id: f.person_id, steps: ["after_accept"],
      after_accept_delay_seconds: 30, follow_up_delay_seconds: 3600, templates: { after_accept: "Hello {first_name}" },
      previews: { after_accept: "Hello Sam" } } })
  lockActivation(q, q.activations[0], "sequence", { defaults_revision: 8, account_ids: [connection_id] })
  return q
}

for (const outcome of ["accepted", "refused", "conflict", "unsent"]) {
  test(`Deferred settlement applies separate enrollment and sequence results to the original approvals: ${outcome}`, async () => {
    const initial = deferredOutreach()
    const f = deferredWindows(initial)
    const refused = { ...deferredRefusal, restage: true as const }
    const activation = outcome === "refused" ? refused : outcome === "conflict" ?
      { state: "checking" as const, detail: "Check this revision.", conflictRevision: 0 } : { state: "applied" as const, detail: "Active" }
    const row = outcome === "refused" ? refused : { state: "enrolled" as const, detail: "Enrolled" }
    await f.defer(q => {
      if (outcome === "unsent") releaseUnsent(q, "batch")
      else settleRows(q, "batch", q.cards.map(c => ({ row_id: c.row_id, ...row })))
    }, q => {
      if (outcome === "unsent") releaseUnsent(q, "sequence")
      else Object.assign(q.activations[0], activation)
    })
    await f.compete(q => {
      secondConversation(q)
      q.cards.reverse()
      if (outcome !== "unsent") settleRows(q, "batch", [{ row_id: "second", state: "skipped", detail: "Already present" }])
    })
    const expected = f.saved()[f.owner]
    if (outcome === "unsent") {
      releaseUnsent(expected, "batch")
      releaseUnsent(expected, "sequence")
    } else {
      Object.assign(expected.cards[1], row)
      Object.assign(expected.activations[0], activation)
    }
    assert.deepEqual((await f.open()).value, expected)
    assert.deepEqual(f.saved(), { [f.owner]: expected, [f.sibling]: f.foreign })
    assert.equal(f.io.writes, 2)
  })
}

for (const change of ["request", "member", "partial release", "terminal"]) {
  test(`Deferred settlement preserves changed enrollment and sequence approvals: ${change}`, async () => {
    const f = deferredWindows(deferredOutreach())
    await f.defer(q => {
      if (change === "partial release") releaseUnsent(q, "batch")
      else settleRows(q, "batch", q.cards.map(c => ({ row_id: c.row_id, state: "enrolled", detail: "Added" })))
    }, q => { Object.assign(q.activations[0], { state: "applied", detail: "Active" }) })
    await f.compete(q => {
      secondConversation(q)
      const a = q.activations[0]
      if (change === "request") {
        q.enrollments[0].request.expected_revision = 7
        a.review.previews.after_accept = "Hello Pat"
      } else if (change === "member") {
        q.enrollments[0].sender_urn = "other"
        a.review.sender.member_urn = "other"
      } else if (change === "partial release") {
        q.cards[0].signal_summary = "Changed evidence."
        a.conflictRevision = 3
      } else {
        settleRows(q, "batch", q.cards.map(c => ({ row_id: c.row_id, state: "blocked", detail: "Stopped" })))
        Object.assign(a, { state: "blocked", detail: "Paused" })
      }
    })
    const newer = f.saved()
    assert.deepEqual((await f.open()).value, newer[f.owner])
    assert.deepEqual(f.saved(), newer)
    assert.equal(f.io.writes, 1)
  })
}
