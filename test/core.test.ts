import { test } from "node:test"
import assert from "node:assert/strict"
import { Folder, Ledger, merge } from "../gui/core/ledger.ts"
import { Guard, locked, skip, reconcile } from "../gui/core/guard.ts"
import { Tick } from "../gui/core/tick.ts"
import { Voice, learn, examples, suggest } from "../gui/core/voice.ts"
import { Settings, allowed, settingsView, titles } from "../gui/core/settings.ts"
import type { ViewState } from "../gui/core/surface.ts"
import { tokens, Tokens } from "../gui/core/tokens.ts"
import type { Adapter, Blueprint, Contract, Item, Sample, Source } from "../gui/core/types.ts"

async function loadSurface() {
  const load = () => import("../gui/core/surface.ts")
  if (process.versions.bun) return load()
  const { registerHooks } = await import("node:module")
  const core = new URL("../gui/core/", import.meta.url).href
  const hooks = registerHooks({ resolve(id, options, next) {
    return next(options.parentURL?.startsWith(core) && /^\.\/[\w-]+$/.test(id) ? `${id}.ts` : id, options)
  } })
  try { return await load() } finally { hooks.deregister() }
}
const { Surface, visible } = await loadSurface()

const blueprint: Blueprint = { id: "smore-example", name: "Example", role: "Review", slash: "/example",
  shortcut: "alt+shift+e", scopes: ["agents:read"], requiredTools: [], settings: [{ key: "account", label: "Account", initial: "" }] }
const api: Contract = { tools: async () => [], call: async () => { throw new Error("Unexpected call") } }
function source(id = "one", timestamp = 5): Source {
  return { id, title: `Recipient ${id}`, timestamp, context: "Thread", fields: { sender: "test" } }
}
function pending(id = "one"): Item {
  return { ...source(id), body: "Reviewed words", state: "pending" }
}
function adapter(changes: Partial<Adapter> = {}): Adapter {
  return {
    async discover() { return [] }, async validate() { return undefined },
    preview: row => `${row.title}\n${row.body}`,
    async dispatch() { return { state: "queued", receiptId: "batch" } },
    async receipt() { return { state: "sent", receiptId: "batch" } },
    async draft() { return "" }, ...changes,
  }
}

test("the ledger deduplicates canonical ids without replacing a review, decision or delivery lock", () => {
  const old = ["pending", "skipped", "checking", "queued", "submitted", "sent", "blocked"].map((state, index) => {
    const row = pending(String(index))
    row.state = state as Item["state"]
    if (state === "checking") row.approval = { key: "approved", preview: row.body, body: row.body }
    return row
  })
  const result = merge(old, [...old.map(item => source(item.id, 100)), source("next", 6), source("next", 7)])
  assert.equal(result.length, 8)
  assert.equal(result[0].timestamp, 7)
  assert.equal(result[0].body, "")
  assert.deepEqual(result.slice(1), old)
  const injected = { ...source("external"), state: "sent", body: "unreviewed", approval: { key: "untrusted" } }
  assert.deepEqual(merge([], [injected]), [{ ...source("external"), state: "pending", body: "" }])
  const cleared = { ...pending(), edited: true, body: "" }
  assert.equal(merge([cleared], [source("one", 200)])[0], cleared)
})

test("private migration verifies every session before deleting a shared legacy file and preserves divergent copies", async () => {
  const sessions = { a: ["a"], b: ["b"] }
  let legacy = JSON.stringify({ version: 1, sessions })
  let copy = ""
  const stat = (exists: boolean) => ({ exists, isDir: false, size: 0, modified: 0 })
  const source = { async StatAsync() { return stat(!!legacy) }, async ReadFileAsync() { return { text: legacy } },
    async DeleteFileAsync() { legacy = ""; return { ok: true } } }
  const disk = { async StatAsync() { return stat(!!copy) }, async ReadFileAsync() { return { text: copy } },
    async WriteFileAsync(_: string, value: string | Uint8Array) { copy = String(value); return { ok: true } } }
  const migrate = (id: string) => Folder<{ queue: string[] }>(disk, "smore-linkedin", id, () => true, Array.isArray).migrate(source, ["queue"])
  await migrate("a")
  assert.ok(legacy)
  assert.deepEqual(JSON.parse(copy).sessions, { a: ["a"] })
  await migrate("b")
  assert.equal(legacy, "")
  assert.deepEqual(JSON.parse(copy).sessions, sessions)
  legacy = JSON.stringify({ version: 1, sessions: { a: ["older"] } })
  await migrate("a")
  assert.ok(legacy)
  assert.deepEqual(JSON.parse(copy).sessions, sessions)
})

test("workspace storage serializes writes, preserves other sessions and refuses stale or damaged data", async () => {
  const files = new Map<string, string>()
  const disk = {
    async StatAsync(path: string) { return { exists: files.has(path), isDir: false, size: 0, modified: 0 } },
    async ReadFileAsync(path: string) { return { text: files.get(path) } },
    async WriteFileAsync(path: string, value: string | Uint8Array) { files.set(path, String(value)); return { ok: true } },
  }
  let active = true
  const first = Ledger(disk, blueprint.id, "session1", () => active)
  const second = Ledger(disk, blueprint.id, "session2", () => true)
  await first.read("queue", [])
  await Promise.all([first.write("queue", [pending("a")]), first.write("queue", [pending("b")])])
  assert.deepEqual(await second.read("queue", []), [])
  await second.write("queue", [pending("c")])
  assert.deepEqual(await first.read("queue", []), [pending("b")])
  await first.read("lists", { settings: Settings(blueprint), sources: [] })
  await first.write("lists", { settings: Settings(blueprint), sources: ["watch"] })
  await first.read("voice", [])
  await first.write("voice", [{ key: "confirmed", body: "Saved" }])
  assert.deepEqual([...files.keys()], ["queue", "lists", "voice"].map(s => `.opencode/smore-example-${s}.json`))
  const path = ".opencode/smore-example-queue.json"
  const safe = files.get(path)!
  const sent = { ...pending(), state: "sent", approval: { key: "key", body: pending().body, preview: "Reviewed words" } }
  for (const bad of [[null], [pending(), pending()], [{ ...pending(), state: "sent" }], [{ ...pending(), fields: { id: 8 } }],
    [sent], [{ ...sent, receiptId: " " }]]) {
    files.set(path, JSON.stringify({ version: 1, sessions: { session1: bad } }))
    await assert.rejects(() => first.read("queue", []), /Invalid saved data/)
  }
  files.set(path, safe)
  await first.read("queue", [])
  await assert.rejects(() => first.write("queue", [pending(), pending()]), /Invalid saved data/)
  assert.equal(files.get(path), safe)
  files.set(path, files.get(path)!.replace("Recipient b", "External change"))
  await assert.rejects(() => first.write("queue", []), /changed/)
  files.set(path, "{")
  await assert.rejects(() => first.read("queue", []))
  active = false
  await assert.rejects(() => first.write("voice", []), /Session changed/)
  assert.throws(() => Ledger(disk, "../another", "session", () => true))
})

test("A single-session write captures its input before waiting and checks the exact saved version", async () => {
  const session = JSON.stringify(["workspace", "/project/東京", "chat"])
  let text = ""
  const disk = {
    async StatAsync() { return { exists: !!text, isDir: false, size: text.length, modified: 0 } },
    async ReadFileAsync() { return { text } },
    async WriteFileAsync(_path: string, value: string | Uint8Array) { text = String(value); return { ok: true } },
  }
  const store = Folder<{ queue: string[] }>(disk, "smore-linkedin", session, () => true, Array.isArray)
  await store.read("queue", [])
  const first = ["One", "Two"]
  const pending = store.write("queue", first)
  first.push("Late change")
  await pending
  assert.deepEqual(JSON.parse(text).sessions[session], ["One", "Two"])
  await store.write("queue", ["Ignored"], undefined, saved => saved.concat("Three"))
  assert.deepEqual(JSON.parse(text).sessions[session], ["One", "Two", "Three"])
  text = text.replace("Three", "Other")
  await assert.rejects(store.write("queue", ["Replace"]), /Saved drafts changed/)
  assert.deepEqual(JSON.parse(text).sessions[session], ["One", "Two", "Other"])
})

test("Saving the middle session preserves both neighbours and detects same-length edits in any position", async () => {
  const session = JSON.stringify(["workspace", "/drafts/東京", "chat \"two\""])
  const neighbours = { first: ["one"], [session]: ["two"], last: ["three"] }
  let text = JSON.stringify({ version: 1, sessions: neighbours })
  const disk = {
    async StatAsync() { return { exists: true, isDir: false, size: text.length, modified: 0 } },
    async ReadFileAsync() { return { text } },
    async WriteFileAsync(_path: string, value: string | Uint8Array) { text = String(value); return { ok: true } },
  }
  const store = Folder<{ queue: string[] }>(disk, "smore-linkedin", session, () => true, Array.isArray)
  assert.deepEqual(await store.read("queue", []), ["two"])
  await store.write("queue", ["new"])
  assert.deepEqual(JSON.parse(text).sessions, { ...neighbours, [session]: ["new"] })
  text = text.replace('["one"]', '["ONE"]')
  await store.write("queue", ["two"])
  text = text.replace('["three"]', '["THREE"]')
  await store.write("queue", [], undefined, latest => latest.concat("four"))
  assert.deepEqual(JSON.parse(text).sessions, { first: ["ONE"], [session]: ["two", "four"], last: ["THREE"] })
  text = text.replace('["two"', '["TWO"')
  const changed = text
  await assert.rejects(store.write("queue", ["wrong"]), /Saved drafts changed/)
  assert.equal(text, changed)
})

test("A large queue snapshots nested fields before an asynchronous save and detects later edits across the file", async () => {
  const cards = Array.from({ length: 513 }, (_, i) => ({
    id: `lead-${i}`, title: `李 ${i} "quoted"`, list: { id: "shared", name: "Demo" }, evidence: [{ source: "post" }],
  }))
  const data = { before: { cards: [] }, cards, statuses: [{ id: "lead-0", status: "Open" }], after: ["a", "b"] }
  const sessions = { first: { cards: [] }, active: data, last: { cards: [{ id: "done" }] } }
  let text = JSON.stringify({ version: 1, sessions })
  const disk = {
    async StatAsync() { return { exists: true, isDir: false, size: text.length, modified: 0 } },
    async ReadFileAsync() { return { text } },
    async WriteFileAsync(_path: string, value: string | Uint8Array) { text = String(value); return { ok: true } },
  }
  const store = Folder<{ queue: typeof data }>(disk, "smore-linkedin", "active", () => true, q => Array.isArray(q.cards))
  const loaded = await store.read("queue", data)
  loaded.cards[256].title = "Changed"
  const captured = JSON.stringify({ version: 1, sessions: { ...sessions, active: loaded } })
  const pending = store.write("queue", loaded)
  loaded.cards[0].list.name = "Too late"
  loaded.cards[512].evidence[0].source = "Too late"
  loaded.statuses[0].status = "Too late"
  loaded.after.pop()
  await pending
  assert.equal(text, captured)
  text = text.replace('"done"', '"sent"')
  await store.write("queue", data, undefined, latest => ({ ...latest, after: ["merged"] }))
  assert.equal(text, captured.replace('"done"', '"sent"').replace('["a","b"]', '["merged"]'))
  const saved = text
  for (const target of ['"lead-0"', '"Changed"', '"lead-512"', '"Open"', '"merged"']) {
    text = saved.replace(target, target.toUpperCase())
    assert.notEqual(text, saved)
    await assert.rejects(store.write("queue", data), /Saved drafts changed/)
    assert.equal(text, saved.replace(target, target.toUpperCase()))
  }
})

test("overlapping saves from two sessions preserve both drafts and detect a stale copy on return", async () => {
  let text = ""
  const disk = {
    async StatAsync() { return { exists: !!text, isDir: false, size: 0, modified: 0 } },
    async ReadFileAsync() { return { text } },
    async WriteFileAsync(_path: string, value: string | Uint8Array) { text = String(value); return { ok: true } },
  }
  const first = Ledger(disk, blueprint.id, "first", () => true)
  const second = Ledger(disk, blueprint.id, "second", () => true)
  const stale = Ledger(disk, blueprint.id, "first", () => true)
  await Promise.all([first, second, stale].map(session => session.read("queue", [])))
  await Promise.all([first.write("queue", [pending("a")]), second.write("queue", [pending("b")])])
  assert.deepEqual(JSON.parse(text).sessions, { first: [pending("a")], second: [pending("b")] })
  await assert.rejects(() => stale.write("queue", [pending("stale")]), /changed/)
  assert.deepEqual(await first.read("queue", []), [pending("a")])
})

test("A failed queue write requires a fresh read before any queued save can replace the file", async () => {
  let text = JSON.stringify({ version: 1, sessions: { first: ["saved"], second: ["other"] } })
  let attempts = 0
  const disk = {
    async StatAsync() { return { exists: true, isDir: false, size: text.length, modified: 0 } },
    async ReadFileAsync() { return { text } },
    async WriteFileAsync(_path: string, value: string | Uint8Array) {
      if (!attempts++) return { ok: false }
      text = String(value)
      return { ok: true }
    },
  }
  const store = Folder<{ queue: string[] }>(disk, "smore-linkedin", "first", () => true, Array.isArray)
  await store.read("queue", [])
  const first = store.write("queue", ["failed"])
  const other = store.write("queue", ["pending"])
  await assert.rejects(first, /save/)
  await assert.rejects(other, /Saved drafts changed/)
  assert.equal(attempts, 1)
  assert.deepEqual(await store.read("queue", []), ["saved"])
  await store.write("queue", ["reviewed"])
  assert.deepEqual(JSON.parse(text).sessions, { first: ["reviewed"], second: ["other"] })
})

test("settings accept only manual or hourly checks and a positive whole learning threshold", () => {
  const defaults = Settings(blueprint)
  assert.deepEqual(defaults, { learningEnabled: false, learningThreshold: 100, tickCadence: 0,
    microphone: "", channel: { account: "" } })
  assert.deepEqual(Object.keys(titles).sort(), ["learningThreshold", "tickCadence"])
  for (const tickCadence of [0, 60]) {
    assert.ok(allowed("tickCadence", tickCadence))
    assert.equal(Settings(blueprint, { tickCadence }).tickCadence, tickCadence)
  }
  for (const tickCadence of [-1, 1, 30, 59.9, 61, 1440, Infinity, NaN]) {
    assert.equal(allowed("tickCadence", tickCadence), false)
    assert.equal(Settings(blueprint, { tickCadence }).tickCadence, 0)
  }
  for (const learningThreshold of [1, 100, 10001, Number.MAX_SAFE_INTEGER]) {
    assert.ok(allowed("learningThreshold", learningThreshold))
    assert.equal(Settings(blueprint, { learningThreshold }).learningThreshold, learningThreshold)
  }
  for (const learningThreshold of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(allowed("learningThreshold", learningThreshold), false)
    assert.equal(Settings(blueprint, { learningThreshold }).learningThreshold, 100)
  }
})

test("manual and hourly ticks preflight once, retain every distinct item and stop on disposal", async () => {
  const events: string[] = []
  const lists = { settings: Settings(blueprint, { tickCadence: 60 }), sources: ["watched"] }
  const rows = Array.from({ length: 10001 }, (_, i) => source(`lead-${i}`, i))
  let fire!: () => Promise<void>
  const delay = ((seconds: number, fn: () => Promise<void>) => {
    assert.equal(seconds, 3600)
    fire = fn
    return { cancel() {} }
  }) as TaskLibrary["delay"]
  const client = { ...api, async tools() { events.push("tools"); return [] } }
  const channel = adapter({ async discover(contract, input) {
    assert.equal(input, lists)
    assert.equal(contract, client)
    events.push("discover")
    return [source("lead-1", -1), ...rows, source(" ", 20), source("invalid", NaN), source("lead-1", 20000)]
  } })
  const tick = Tick(client, channel, lists, () => true, async items => {
    assert.equal(items.length, rows.length)
    assert.equal(new Set(items.map(item => item.id)).size, rows.length)
    assert.equal(items[0].timestamp, 20000)
    assert.equal(items[1].id, "lead-10000")
    assert.equal(items.at(-1)?.id, "lead-0")
    assert.ok(items.every((item, index) => !index || item.timestamp < items[index - 1].timestamp))
    events.push(items[0].id)
  }, delay, error => { throw error })
  await Promise.all([tick.now(), tick.now()])
  assert.deepEqual(events, ["tools", "discover", "lead-1"])
  tick.schedule()
  await fire()
  tick.dispose()
  await fire()
  await tick.now()
  assert.deepEqual(events, ["tools", "discover", "lead-1", "tools", "discover", "lead-1"])
})

test("a tick completing after navigation never commits to another session", async () => {
  let active = true
  const channel = adapter({ async discover() { active = false; return [source()] } })
  const tick = Tick(api, channel, { settings: Settings(blueprint), sources: [] }, () => active,
    async () => assert.fail("stale commit"), () => ({ cancel() {} }), error => { throw error })
  await tick.now()
})

test("a previously scheduled callback cannot perform a lookup once checks are replaced or disabled", async () => {
  const callbacks: (() => Promise<void>)[] = []
  const lists = { settings: Settings(blueprint, { tickCadence: 60 }), sources: ["first"] }
  const delay = ((_seconds: number, run: () => Promise<void>) => {
    callbacks.push(run)
    return { cancel() {} }
  }) as TaskLibrary["delay"]
  let checks = 0
  const tick = Tick(api, adapter({ async discover() { checks++; return [] } }), lists, () => true,
    async () => {}, delay, error => { throw error })
  tick.schedule()
  tick.schedule()
  await callbacks[0]()
  lists.settings.tickCadence = 0
  tick.schedule()
  await callbacks[1]()
  lists.settings.tickCadence = 5
  tick.schedule()
  assert.equal(checks, 0)
  assert.equal(callbacks.length, 2)
  await tick.now()
  assert.equal(checks, 1)
  tick.dispose()
})

test("ticks drop results when the watched list changes and stop before discovery on a stale preflight", async () => {
  const lists = { settings: Settings(blueprint), sources: ["first"] }
  const seen: string[][] = []
  let lookups = 0
  const client = { ...api, async tools() {
    if (lookups === 2) lists.sources = ["third"]
    return []
  } }
  const channel = adapter({ async discover() {
    lookups++
    if (seen.length) lists.sources = ["second"]
    return [source("duplicate", 7), source("other", 3), source("duplicate", 9)]
  } })
  const tick = Tick(client, channel, lists, () => true, async items => { seen.push(items.map(row => row.id)) },
    () => ({ cancel() {} }), error => { throw error })
  await tick.now()
  await tick.now()
  await tick.now()
  assert.equal(lookups, 2)
  assert.deepEqual(seen, [["duplicate", "other"]])
})

test("empty, skipped, canceled, changed and invalid drafts never dispatch", async () => {
  let sends = 0
  const channel = adapter({ async dispatch() { sends++; return { state: "sent" } } })
  const guard = Guard(api, channel, async () => assert.fail("unexpected save"), () => true)
  const settings = Settings(blueprint)
  const row = pending()
  await guard.send({ ...row, body: " " }, settings, async () => assert.fail("empty"))
  await guard.send(row, settings, async () => false)
  await guard.send(row, settings, async text => {
    assert.equal(text, "Recipient one\nReviewed words")
    row.body = "changed"
    return true
  })
  await guard.send(row, settings, async () => { row.fields.sender = "another"; return true })
  channel.preview = () => row.body
  await guard.send(row, settings, async () => assert.fail("incomplete preview"))
  channel.validate = async () => "Wait for the account to cool down."
  assert.match((await guard.send(row, settings, async () => assert.fail("not valid")))!, /cool down/)
  skip(row)
  await guard.send(row, settings, async () => true)
  assert.equal(sends, 0)
  assert.equal(row.state, "skipped")
})

test("a delivery lock must persist before dispatch, and a failed save sends nothing", async () => {
  let sends = 0
  const channel = adapter({ async dispatch() { sends++; return { state: "sent" } } })
  const guard = Guard(api, channel, async () => { throw new Error("Disk full") }, () => true)
  await assert.rejects(() => guard.send(pending(), Settings(blueprint), async () => true), /Disk full/)
  assert.equal(sends, 0)
})

test("the preflight notice is part of the approval, and withdrawing needs its own durable confirmation", async () => {
  const row = pending()
  row.fields.withdraw = "true"
  let saved = ""
  let calls = 0
  const channel = adapter({
    async validate() { return { notice: "Review these rules first.", options: { category: "review" } } },
    async withdraw(_client, approved, key) {
      assert.equal(key, approved.approval?.key + ":withdraw")
      assert.match(JSON.parse(saved).withdrawal, /uncertain/)
      calls++
      throw new Error("unavailable")
    },
  })
  const guard = Guard(api, channel, async () => { saved = JSON.stringify(row) }, () => true)
  let preview = ""
  await guard.send(row, Settings(blueprint), async value => { preview = value; return true })
  assert.equal(preview, `Review these rules first.\n\n${row.title}\n${row.body}`)
  assert.equal(row.approval?.preview, preview)
  assert.deepEqual(row.approval?.options, { category: "review" })
  await guard.withdraw(row, async () => assert.fail("not delivered"))
  reconcile(row, { state: "sent", receiptId: "batch" })
  await guard.withdraw(row, async () => false)
  assert.equal(row.withdrawal, undefined)
  await assert.rejects(() => guard.withdraw(row, async value => value === preview))
  await guard.withdraw(row, async () => assert.fail("locked"))
  assert.equal(calls, 1)
  assert.equal(row.state, "sent")
})

test("a channel can bind duplicate approvals to one destination key across sessions", async () => {
  const keys: string[] = []
  const channel = adapter({
    idempotencyKey: row => `answer:${row.id}`,
    async dispatch(_api, row, key) {
      assert.equal(row.approval?.key, key)
      keys.push(key)
      return { state: "checking" }
    },
  })
  for (const id of ["post", "post", "invalid key"]) {
    const row = pending(id)
    const guard = Guard(api, channel, async () => {}, () => true)
    await guard.send(row, Settings(blueprint), async () => true)
    if (id !== "post") assert.equal(row.approval, undefined)
  }
  assert.deepEqual(keys, ["answer:post", "answer:post"])
})

test("suggestions are checked by id on demand and selected locally from passing options", async () => {
  let writes = 0
  const job = { draft_id: "job", type: "reply", platform: "example", state: "writing", poll_after_s: 0 }
  const channel = adapter({ async draft() { writes++; return job } })
  const row = pending()
  const request = await suggest(api, channel, row, [])
  assert.equal(request.pending?.id, "job")
  row.suggestion = request.pending
  const answer = { ...job, state: "ready", options: [
    { body: "Wrong", facts: { local_check: "fail" } },
    { body: "A much longer question about the next steps?", facts: { local_check: "pass" } },
    { body: "Thanks", facts: { local_check: "pass" } },
  ] }
  const client: Contract = { ...api, async call<T>(name: string, input: Record<string, unknown>) {
    assert.equal(name, "smore_get_draft")
    assert.deepEqual(input, { draft_id: "job" })
    return answer as T
  } }
  assert.equal((await suggest(client, channel, row, [])).text, answer.options[1].body)
  assert.equal((await suggest(client, channel, row, ["Hi"])).text, "Thanks")
  answer.draft_id = "another"
  await assert.rejects(() => suggest(client, channel, row, []))
  assert.equal(writes, 1)
  assert.equal(row.body, "Reviewed words")
})

test("suggestions exclude failed rewrites and unchecked claims before local ranking", async () => {
  const facts = { local_check: "pass" }
  const option = { body: "Short", facts }
  const safe = { body: "Here is the checked draft.", facts, checks: { clean: true },
    guard: { ran: true, passed: true, failed: [] }, claims: { status: "pass" } }
  const job = { draft_id: "job", type: "message", platform: "example", state: "ready", poll_after_s: null,
    options: [
      { ...option, checks: { clean: false } },
      { ...option, guard: { ran: true, passed: false, failed: ["numbers_changed"] } },
      { ...option, guard: { ran: false, passed: true, failed: [] } },
      { ...option, claims: { status: "unchecked" } },
      { ...option, claims: { status: "fail" } },
    ] }
  const channel = adapter({ async draft() { return job } })
  const row = pending()
  assert.equal((await suggest(api, channel, row, [])).text, undefined)
  job.options.push(safe)
  assert.equal((await suggest(api, channel, row, ["Short"])).text, safe.body)
  for (const status of ["possible_ban", "banned", "unknown", "no_rule_found"]) {
    const policy = adapter({ async draft() { return { ...job, ai_policy: { status } } } })
    const result = await suggest(api, policy, row, [])
    assert.equal(result.text, status === "no_rule_found" ? safe.body : undefined)
  }
})

test("a lost send response stays locked across reloads; only a receipt can advance it", async () => {
  let calls = 0
  let saved = ""
  const row = pending()
  const channel = adapter({ async dispatch(itemApi, item, key) {
    assert.equal(itemApi, api)
    assert.equal(key, item.approval?.key)
    assert.equal(JSON.parse(saved).state, "checking")
    calls++
    throw new Error("timeout")
  } })
  const guard = Guard(api, channel, async () => { saved = JSON.stringify(row) }, () => true)
  const send = (item: Item) => guard.send(item, Settings(blueprint), async () => true)
  await Promise.all([send(row), send(row)])
  const restored = JSON.parse(saved) as Item
  assert.equal(restored.state, "checking")
  assert.equal(locked(restored), true)
  skip(restored)
  await send(restored)
  assert.equal(calls, 1)
  reconcile(restored, { state: "queued", receiptId: "approved" })
  reconcile(restored, { state: "sent", receiptId: "wrong" })
  reconcile(restored, { state: "sent" })
  assert.equal(restored.state, "queued")
  reconcile(restored, { state: "submitted", receiptId: "approved" })
  reconcile(restored, { state: "queued" })
  assert.equal(restored.state, "submitted")
  reconcile(restored, { state: "sent", receiptId: "approved" })
  reconcile(restored, { state: "blocked" })
  assert.equal(restored.state, "sent")
})

test("learning needs opt-in, an approved sent body, a distinct receipt and the configured threshold", async () => {
  const rows: Sample[] = []
  const settings = Settings(blueprint)
  assert.equal(settings.learningThreshold, 100)
  assert.equal(settings.learningEnabled, false)
  const guard = Guard(api, adapter(), async () => {}, () => true)
  const row = pending()
  await guard.send(row, settings, async () => true)
  assert.equal(row.state, "queued")
  assert.equal(learn(rows, row, { ...settings, learningEnabled: true }), false)
  reconcile(row, { state: "sent", receiptId: "batch" })
  assert.equal(learn(rows, row, settings), false)
  settings.learningEnabled = true
  assert.equal(learn(rows, { ...row, body: "unapproved" }, settings), false)
  assert.equal(learn(rows, row, settings), true)
  assert.equal(learn(rows, row, settings), false)
  assert.deepEqual(examples(rows, settings), [])
  settings.learningThreshold = 1
  assert.deepEqual(examples(rows, settings), [row.body])
  settings.learningEnabled = false
  assert.deepEqual(examples(rows, settings), [])
})

test("microphone choice and dictation use the local session and discard stale audio", async () => {
  let text = ""
  let active = true
  const editor = { Text: () => text, Insert: (value: string) => { text += value } } as Editor
  const audio = {
    ListInputDevicesAsync: async () => [{ id: "mic1", name: "USB" }],
    async StartCaptureAsync(options: AudioCaptureOptions) {
      assert.equal(options.deviceId, "mic1")
      return { StopAsync: async () => new Uint8Array([0, 1, 2, 3]), Cancel() {} }
    },
  } as unknown as AudioService
  const server = { async RpcAsync(id: string, method: string, input: { audio: string }, opts: ServerRequestOptions) {
    assert.equal(id, "voice-dictation.voice")
    assert.equal(method, "nemotronTranscribe")
    assert.equal(opts.directory, "/local")
    assert.equal(opts.server, "local")
    assert.equal(input.audio, "AAECAw==")
    return { ok: true, json: { output: { text: "Hello" } } }
  } } as unknown as ServerService
  const voice = Voice(audio, server, "/local", () => active, () => {})
  const dialog = { SelectAsync: async (spec: DialogSelectSpec) => spec.options[1].value } as DialogService
  assert.equal(await voice.choose(dialog, ""), "mic1")
  await voice.toggle(editor, "mic1")
  assert.equal(voice.recording, true)
  await voice.toggle(editor, "mic1")
  assert.equal(text, "Hello")
  await voice.toggle(editor, "mic1")
  text = "New edit"
  await voice.toggle(editor, "mic1")
  assert.equal(text, "New edit")
  await voice.toggle(editor, "mic1")
  active = false
  voice.cancel()
  assert.equal(voice.recording, false)
})

test("the Field Guide palette, sidebar, filters, manual gate, list sheet and settings render through the same surface", () => {
  assert.deepEqual([tokens.cream, tokens.paper, tokens.mist, tokens.ink, tokens.moss, tokens.pine, tokens.flame],
    ["#F5F4EE", "#FBFAF6", "#DCE4DA", "#2F382E", "#4B6753", "#2C3C31", "#FF6A2B"])
  assert.equal(Tokens(true).text, "#EDEDED")
  assert.equal(tokens.font.body, "Geist")
  const settings = Settings(blueprint, { tickCadence: -1, learningThreshold: 0 })
  assert.deepEqual([settings.tickCadence, settings.learningThreshold], [0, 100])
  const items = merge([], [source("old", 1), source("new", 2), source("last", 3)])
  skip(items[2])
  items[1].state = "sent"
  assert.deepEqual(visible(items, "New").map(row => row.id), ["last"])
  assert.deepEqual(visible(items, "Skipped").map(row => row.id), ["old"])
  assert.deepEqual(visible(items, "Replied").map(row => row.id), ["new"])
  assert.deepEqual(visible(items, "All").map(row => row.id), ["last", "new", "old"])
  const ui = new Proxy({}, { get: (_, name) => (...args: unknown[]) => ({ name, args }) }) as UiLibrary
  const state: ViewState = { page: "queue", items, lists: { settings, sources: [] }, filter: "New", manual: false,
    busy: false, recording: false, samples: [], selected: "", setup: true, message: "", editor: {} as Editor, sources: {} as Editor }
  const auth = { phase: "signed_out" as const, waiting: false, workspace: "", message: "" }
  const view = Surface(ui, Tokens(false), blueprint, state, auth, () => {}, () => {}, settingsView, () => {})
  assert.match(JSON.stringify(view.sidebar()), /Sign in or review locally/)
  assert.match(JSON.stringify(view.panel()), /Review locally/)
  state.manual = true
  assert.match(JSON.stringify(view.panel()), /Lists to watch/)
  state.page = "settings"
  assert.match(JSON.stringify(view.panel()), /0 \/ 100 confirmed sends/)
  assert.match(JSON.stringify(view.panel()), /Account: Set up/)
  assert.match(JSON.stringify(view.panel()), /Auto-tick: Off/)
  settings.tickCadence = 60
  assert.match(JSON.stringify(view.panel()), /Auto-tick: Hourly/)
  state.page = "compose"
  state.selected = "last"
  assert.equal(items[0].body, "")
  assert.doesNotMatch(JSON.stringify(view.panel()), /Review before sending/)
})
