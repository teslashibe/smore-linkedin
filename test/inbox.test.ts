import assert from "node:assert/strict"
import { test } from "node:test"
import type { Contract } from "../gui/core/types.ts"
import { InboxCache } from "../gui/core/inboxCache.ts"
import { DashboardCache } from "../gui/core/dashboardCache.ts"
import {
  classifyRefusal, conversationKey, conversationName, conversationPreview, dispatchReply, filterConversations,
  inboxCounts, inboxFilters, listConversations, markConversation, messageLabel, pollReply, readThread, refreshInbox,
  replyMode, reviewReply, inboxStage, inboxTime, searchConversations,
} from "../gui/inbox.ts"
import type { Conversation, Message, ReplyArgs } from "../gui/inbox.ts"

const list = "smore_list_linkedin_conversations"
const read = "smore_get_linkedin_conversation"
const submit = "smore_submit_linkedin_message"
const poll = "smore_get_linkedin_reply"
const mark = "smore_mark_linkedin_conversation"
const manual = "smore_refresh_linkedin_inbox"
const sync = "smore_sync_linkedin_activity"
const sender = { connection_id: "connection-1", member_urn: "urn:li:member:1", can_send: true }
const recipient = "urn:li:member:2"
const urn = "urn:li:msg_conversation:one"
const when = (i: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString()
const listArgs = { sender_urn: sender.member_urn, limit: 100 }
const threadArgs = { ...listArgs, conversation_urn: urn }
const account = { connection_id: sender.connection_id }
const queued = { reply_id: "reply-1", run_id: "run-1" }
const key = "approved:1"
const body = "  Here's the link:\nhttps://example.org/details?a=1&b=2  "

function message(i: number, direction: Message["direction"] = "inbound", fields: Partial<Message> = {}): Message {
  return { urn: `urn:li:msg_message:${i}`, conversation_urn: urn, recipient_urn: recipient,
    sender_urn: direction === "outbound" ? sender.member_urn : recipient, direction, kind: "human",
    body: `Message ${i}`, sent_at: when(i), has_attachment: false, ...fields }
}

const row: Conversation = {
  urn, sender_urn: sender.member_urn, recipient_urn: recipient, latest_at: when(3), needs_reply: true,
  conversation_state: "", last_message: message(3),
  person: { name: "Sam Lee", first_name: "Sam", title: "Director", company: "Example", linkedin_url: "https://www.linkedin.com/in/sam" },
}
const invitation = { note: "Let's connect", sent_at: when(0), source_batch_id: "batch", source_row_id: "row",
  provider_message_urn: message(0).urn }
const normal: ReplyArgs = { ...account, conversation_urn: urn, body, expected_inbound_urn: message(3).urn }
const refused = (code: string) => Object.assign(new Error("private provider details"), { code })

function fixture(answers: unknown[], available: string[] = []) {
  const calls: [string, Record<string, unknown>, string?][] = []
  let discoveries = 0
  const api: Contract = {
    async tools() {
      discoveries++
      return available.map(name => ({ name, inputSchema: { type: "object" } }))
    },
    async call<T>(name: string, args: Record<string, unknown>, key?: string): Promise<T> {
      calls.push(key === undefined ? [name, args] : [name, args, key])
      assert.ok(calls.length <= answers.length, `Unexpected call to ${name}`)
      const answer = answers[calls.length - 1]
      if (answer instanceof Error) throw answer
      return answer as T
    },
  }
  return { api, calls, discoveries: () => discoveries }
}

test("the selected sender's entire inbox follows opaque cursors, preserving order and distinct invitation rows", async () => {
  const count = 151
  const rows = Array.from({ length: count }, (_, i) => ({ ...row, urn: `${urn}:${i}`, latest_at: when(count - i) }))
  const accepted = { ...row, urn: "", needs_reply: false, last_message: undefined, invitation_context: invitation }
  const second = { ...accepted, recipient_urn: "urn:li:member:3" }
  const f = fixture([...rows.map((entry, i) => ({ items: [entry], next_cursor: `opaque-${i}` })),
    { items: [], next_cursor: "another" }, { items: [rows[0], accepted, second] }])
  const result = await listConversations(f.api, sender.member_urn)
  assert.deepEqual(result, [...rows, accepted, second])
  assert.equal(f.calls.length, count + 2)
  assert.deepEqual(f.calls[0], [list, listArgs])
  assert.deepEqual(f.calls[1], [list, { ...listArgs, cursor: "opaque-0" }])
  assert.deepEqual(f.calls.at(-1), [list, { ...listArgs, cursor: "another" }])
  assert.notEqual(conversationKey(accepted), conversationKey(second))
  assert.notEqual(conversationKey(row), conversationKey({ ...row, sender_urn: "another" }))
  assert.equal(inboxCounts(result)["Needs reply"], count)
})

test("private cache separates workspaces and members, expires incremental reads and tolerates damaged data", async () => {
  let stored = ""
  let busy = false
  const app = { async ReadDataFileAsync() { return stored || null },
    async WriteDataFileAsync(_: string, value: string | Uint8Array) { stored = String(value); return { ok: true } } }
  const lock = { Get: () => busy, Set(value: boolean) { busy = value } } as StoreValue<boolean>
  const cache = (scope = "one", member = sender.member_urn) => InboxCache(app, lock, scope, sender.connection_id, member)
  const first = cache()
  await first.list([row], false, () => true)
  const thread = await readThread(fixture([{ items: [message(3)] }]).api, row)
  await first.store(row, thread, false, () => true)
  const restored = cache()
  assert.deepEqual((await restored.load())?.value, [row])
  assert.deepEqual(restored.thread(row)?.value.messages, thread.messages)
  assert.equal(restored.thread({ ...row, recipient_urn: "different" }), undefined)
  assert.equal(await cache("two").load(), undefined)
  assert.equal(await cache("one", "other").load(), undefined)
  assert.equal(restored.incremental(Date.now() - 3600000), false)
  assert.equal(restored.incremental(Date.now()), true)
  stored = "broken"
  assert.equal(await cache().load(), undefined)
})

test("private dashboard cache separates senders, expires saved activity and accepts valid saved totals", async () => {
  const stored = new Map<string, string>()
  const app = { async ReadDataFileAsync(name: string) { return stored.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string | Uint8Array) { stored.set(name, String(value)); return { ok: true } },
    async ListDataDirAsync() { return [...stored.keys()].map(name => ({ name, path: name, isDir: false, size: 0, modified: 0 })) },
    async DeleteDataFileAsync(name: string) { return stored.delete(name) } }
  let busy = false
  const lock = { Get: () => busy, Set(value: boolean) { busy = value } } as StoreValue<boolean>
  let id = 0
  const cache = (scope = "one", member = sender.member_urn) => DashboardCache(app, lock, scope, sender.connection_id, member, () => `page-${++id}`)
  const now = Date.now()
  const saved = (period: 7 | 30 | 90 = 30) => ({ period, zone: "Europe/London", loaded: true,
    current: { from: now - period * 86400000, to: now, invited: 12, accepted: 4, replied: 2, daily: Array(period).fill(0).map((_, i) => i ? 0 : 12) },
    prior: { from: now - 2 * period * 86400000, to: now - period * 86400000, invited: 3, accepted: 1, replied: 0,
      daily: [3, ...Array(period - 1).fill(0)] } })
  const first = cache()
  const person = { id: "contact", name: "Sam Lee", title: "Design lead", company: "Oak", url: "https://www.linkedin.com/in/sam-lee",
    state: "not_contacted", invited: "", accepted: "", replied: "" }
  const campaign = { id: "design", name: "Design teams" }
  await first.directory({ people: [person], campaigns: [campaign] }, () => true)
  await first.account({ status: "paused", name: "Account campaign", follow_up_delay_seconds: 3600 }, () => true)
  await first.overview(30, saved(), () => true)
  const restored = await cache().load()
  assert.deepEqual(restored?.directory?.people, [person])
  assert.deepEqual(restored?.directory?.campaigns, [campaign])
  assert.equal(restored?.account?.value.status, "paused")
  assert.deepEqual(restored?.overviews[30]?.value, saved())
  assert.equal(restored?.overviews[7], undefined)
  assert.equal(await cache("two").load(), undefined)
  assert.equal(await cache("one", "other").load(), undefined)
  const index = "dashboard-v1.json"
  stored.set(index, JSON.stringify(JSON.parse(stored.get(index)!).map((row: { at: number }) => ({ ...row, at: row.at - 8 * 24 * 3600000 }))))
  assert.equal(await cache().load(), undefined)
  stored.set(index, "broken")
  assert.equal(await cache().load(), undefined)
})

function dashboardStorage() {
  const files = new Map<string, string>()
  const index = "dashboard-v1.json"
  let busy = false
  let token = 0
  const lock = { Get: () => busy, Set(value: boolean) { busy = value } } as StoreValue<boolean>
  const app = {
    async ReadDataFileAsync(name: string) { return files.get(name) ?? null },
    async WriteDataFileAsync(name: string, value: string | Uint8Array) { files.set(name, String(value)); return { ok: true } },
    async ListDataDirAsync() { return [...files.keys()].map(name => ({ name, path: name, isDir: false, size: 0, modified: 0 })) },
    async DeleteDataFileAsync(name: string) { return files.delete(name) },
  }
  const cache = (scope = "one", connection = "sender", member = "member", id?: string) =>
    DashboardCache(app, lock, scope, connection, member, () => id ?? `token${++token}`)
  const campaign = { id: "design", name: "Design teams" }
  const directory = (count = 1001) => ({ campaigns: [campaign], people: Array.from({ length: count }, (_, i) => ({
    id: String(1000 + i), name: `Contact ${i}`, title: "Designer", company: "Oak", url: "", state: "invite_sent",
    invited: "2026-01-01T00:00:00Z", accepted: "", replied: "", ...(i % 2 === 0 && { campaign }),
  })) })
  const pages = () => [...files.keys()].filter(name => name.startsWith("dashboard-people-")).sort()
  return { files, index, cache, directory, pages, app, lock }
}

test("Dashboard restores every page together and rejects missing, foreign, duplicate or damaged contacts", async () => {
  const { files, index, cache, directory, pages } = dashboardStorage()
  const original = directory()
  const saved = cache()
  const account = { status: "paused", name: "Account campaign", follow_up_delay_seconds: 90 }
  await saved.account(account, () => true)
  await saved.directory(original, () => true)
  assert.equal(pages().length, 3)
  assert.deepEqual((await cache().load())?.directory?.people, original.people)
  assert.equal(await cache("one", "different").load(), undefined)
  assert.equal(await cache("one", "sender", "different").load(), undefined)
  const last = "dashboard-people-token1-1000.json"
  const good = files.get(last)!
  const page = JSON.parse(good)
  const item = page.items[0]
  for (const bad of [null, "{", JSON.stringify({ ...page, key: page.key.replace("member", "second") }),
    JSON.stringify({ ...page, token: "token2" }), JSON.stringify({ ...page, offset: 1001 }),
    JSON.stringify({ ...page, items: [["1000", ...item.slice(1)]] }),
    JSON.stringify({ ...page, items: [[item[0], " ".repeat(item[1].length), ...item.slice(2)]] })]) {
    if (bad === null) files.delete(last)
    else files.set(last, bad)
    const restored = await cache().load()
    assert.equal(restored?.directory, undefined)
    assert.deepEqual(restored?.account?.value, account)
  }
  files.set(last, good)
  let reads = 0
  assert.equal(await cache().load(() => ++reads < 3), undefined)
  const damaged = JSON.parse(files.get(index)!)
  damaged[0].directory.size++
  files.set(index, JSON.stringify(damaged))
  assert.equal((await cache().load())?.directory, undefined)
})

test("Dashboard abandons interrupted page writes and preserves the last published snapshot", async () => {
  const { app, index, cache, files, directory, lock } = dashboardStorage()
  const first = directory(1)
  await cache().directory(first, () => true)
  const previous = new Map(files)
  const write = app.WriteDataFileAsync
  for (const failed of ["page", "index", "stale", "read", "collision", "duplicate", "oversize"]) {
    let current = true
    const d = directory(501)
    if (failed === "duplicate") d.people[500].id = d.people[0].id
    if (failed === "oversize") d.people[500].title = "x".repeat(1000000)
    const read = app.ReadDataFileAsync
    if (failed === "read") app.ReadDataFileAsync = async () => { throw new Error("Unavailable") }
    app.WriteDataFileAsync = async (name, value) => {
      if (failed === "page" && name.endsWith("-500.json") || failed === "index" && name === index) return { ok: false }
      if (failed === "stale" && name.endsWith("-0.json")) current = false
      return write(name, value)
    }
    await cache("one", "sender", "member", failed === "collision" ? "token1" : undefined).directory(d, () => current)
    app.ReadDataFileAsync = read
    app.WriteDataFileAsync = write
    assert.equal(lock.Get(), false)
    assert.deepEqual(files, previous, failed)
    assert.deepEqual((await cache().load())?.directory?.people, first.people)
  }
  const fresh = directory(502)
  await cache().directory(fresh, () => true)
  assert.deepEqual((await cache().load())?.directory?.people, fresh.people)
  assert.equal(files.has("dashboard-people-token1-0.json"), false)
})

test("Dashboard prunes only orphaned pages and keeps four distinct sender snapshots", async () => {
  const { files, directory, pages, cache, index } = dashboardStorage()
  const keep = ["smore-linkedin-queue.json", "inbox-v1.json", "dashboard-people-archive.json", "drafts-test.json"]
  for (const file of keep) files.set(file, "untouched")
  files.set("dashboard-people-interrupted-0.json", "orphan")
  for (const name of ["a", "b", "c", "d", "e"]) await cache(name).directory(directory(501), () => true)
  assert.equal((await cache("a").load()), undefined)
  assert.equal(JSON.parse(files.get(index)!).length, 4)
  assert.equal(pages().length, 9)
  assert.equal(files.has("dashboard-people-interrupted-0.json"), false)
  assert.equal(files.has("dashboard-people-token1-0.json"), false)
  for (const name of ["b", "c", "d", "e"]) assert.equal((await cache(name).load())?.directory?.people.length, 501)
  for (const file of keep) assert.equal(files.get(file), "untouched")
})

test("incremental inbox and thread reuse five matching anchors and discard conflicting cached pages", async () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ ...row, urn: `${urn}:${i}`, latest_at: when(9 - i) }))
  const prior = { items: rows, reused: false }
  const first = { items: rows.slice(0, 5), next_cursor: "older" }
  const f = fixture([first])
  assert.deepEqual(await listConversations(f.api, sender.member_urn, undefined, prior), rows)
  assert.equal(prior.reused, true)
  for (const change of [{ sender_urn: "other" }, { pending: [{ state: "send_unknown", kind: "reply", body, queued_at: when(4) }] }]) {
    const unsafe = { items: [...first.items, { ...rows[5], ...change }], reused: false }
    const next = fixture([first, { items: [] }])
    assert.deepEqual(await listConversations(next.api, sender.member_urn, undefined, unsafe), first.items)
    assert.equal(unsafe.reused, false)
  }
  const history = { items: [8, 7, 6, 5, 4, 3, 2, 1].map(i => message(i)), reused: false }
  const thread = fixture([{ items: history.items.slice(0, 5), next_cursor: "older" }])
  assert.deepEqual((await readThread(thread.api, row, undefined, history)).messages, [...history.items].reverse())
  assert.ok(history.reused)
})

test("overlapping inbox pages preserve uncertain delivery and refuse conflicting identities or anchors", async () => {
  const held = { ...row, pending: [{ kind: "reply", body, state: "send_unknown", queued_at: when(4) }] }
  for (const [first, last] of [[row, held], [held, row]]) {
    const f = fixture([{ items: [first], next_cursor: "more" }, { items: [last] }])
    assert.deepEqual(await listConversations(f.api, sender.member_urn), [held])
  }
  for (const other of [{ ...row, recipient_urn: "another" }, { ...row, last_message: message(4) }]) {
    const f = fixture([{ items: [row], next_cursor: "more" }, { items: [other] }])
    await assert.rejects(() => listConversations(f.api, sender.member_urn), /Refresh the inbox/)
  }
})

test("a missing sender, foreign rows and malformed or cycling pages never produce a partial inbox", async () => {
  const empty = fixture([])
  await assert.rejects(() => listConversations(empty.api, undefined), /sender/)
  await assert.rejects(() => listConversations(empty.api, " "), /sender/)
  await assert.rejects(() => refreshInbox(empty.api, account), /sender/)
  assert.equal(empty.discoveries(), 0)
  assert.equal(empty.calls.length, 0)
  for (const answer of [null, {}, { items: null }, { items: [], next_cursor: 3 },
    { items: [{ ...row, sender_urn: "foreign" }] }, { items: [{ ...row, urn: "", recipient_urn: "" }] }]) {
    const f = fixture([answer])
    await assert.rejects(() => listConversations(f.api, sender.member_urn), /inbox/i)
    assert.equal(f.calls.length, 1)
  }
  const f = fixture(["a", "b", "a"].map(next_cursor => ({ items: [row], next_cursor })))
  await assert.rejects(() => listConversations(f.api, sender.member_urn), /repeated/)
  assert.equal(f.calls.length, 3)
})

test("the four views count matching stages and keep done conversations in All", () => {
  const waiting: Conversation = { ...row, conversation_state: "waiting_on_us", needs_reply: false }
  const done: Conversation = { ...row, conversation_state: "done" }
  const sent: Conversation = { ...row, needs_reply: false, last_message: message(3, "outbound") }
  const booked: Conversation = { ...sent, conversation_state: "meeting_booked" }
  const rows = [waiting, done, sent, row, booked]
  assert.deepEqual(inboxFilters, ["Needs reply", "Waiting on them", "Meeting booked", "All"])
  assert.deepEqual(filterConversations(rows, "Needs reply"), [waiting, row])
  assert.deepEqual(filterConversations(rows, "Waiting on them"), [sent])
  assert.deepEqual(filterConversations(rows, "Meeting booked"), [booked])
  assert.equal(inboxStage({ ...booked, needs_reply: true }), "Meeting booked")
  assert.equal(inboxStage(done), "Done")
  assert.deepEqual(filterConversations(rows, "All"), rows)
  assert.deepEqual(inboxCounts(rows), { "Needs reply": 2, All: 5, "Meeting booked": 1, "Waiting on them": 1 })
  assert.deepEqual(inboxCounts([]), { "Needs reply": 0, All: 0, "Meeting booked": 0, "Waiting on them": 0 })
  assert.equal(conversationName(row), "Sam Lee")
  assert.equal(conversationName({ ...row, person: null }), recipient)
  assert.equal(conversationPreview(sent), "You: Message 3")
  assert.equal(conversationPreview({ ...row, last_message: message(3, "inbound", { body: "", has_attachment: true }) }), "Reply: Attachment")
})

test("no waiting state is inferred from an invitation, pending send, system message or missing direction", () => {
  for (const last_message of [undefined, message(2, "unknown"), message(2, "inbound"), message(0, "outbound"),
    message(2, "outbound", { provenance: "invitation" }), message(2, "outbound", { kind: "system" })]) {
    const item = { ...row, needs_reply: false, last_message, invitation_context: invitation,
      pending: [{ kind: "reply", state: "queued", body: "ok", queued_at: when(4) }] }
    assert.equal(inboxStage(item), undefined)
    assert.deepEqual(filterConversations([item], "All"), [item])
  }
})

test("search counts names and companies, excludes message content and tolerates missing profiles", () => {
  const rows = [row, { ...row, person: null }]
  for (const query of [" sAm ", "LEE", "EXamp"]) assert.deepEqual(searchConversations(rows, query), [row])
  assert.equal(searchConversations(rows, "Message").length, 0)
  assert.equal(inboxCounts(searchConversations(rows, " ")).All, 2)
})

test("inbox dates use local calendar days and compact clock labels", () => {
  const now = new Date(2026, 11, 30, 23)
  const time = (day: number) => new Date(2026, 11, day, 15, 5).toISOString()
  assert.equal(inboxTime(time(30), false, now), "3:05 PM")
  assert.equal(inboxTime(time(24), false, now), "Thu 3:05 PM")
  assert.equal(inboxTime(time(23), false, now), "Dec 23")
  assert.equal(inboxTime(time(30), true, now), "Wed, Dec 30, 3:05 PM")
  assert.equal(inboxTime("invalid"), "")
})

test("history reverses the complete newest-first stream once, keeping equal timestamps in server order", async () => {
  const messages = Array.from({ length: 125 }, (_, i) => message(i + 1, i % 2 ? "outbound" : "inbound"))
  messages[124].sent_at = messages[123].sent_at
  const pages = [...messages].reverse().map((entry, i) => ({
    items: [entry], next_cursor: `before-${i}`, checked_at: when(300 - i), inbox_complete: i !== 0,
    invitation_context: invitation,
  }))
  const f = fixture([...pages, { items: [messages[0], message(0, "outbound", { provenance: "invitation" })] }])
  const thread = await readThread(f.api, row)
  assert.deepEqual(thread.messages, messages)
  assert.equal(thread.newest_urn, messages[124].urn)
  assert.equal(thread.checked_at, when(300))
  assert.equal(thread.inbox_complete, false)
  assert.deepEqual(thread.invitation_context, invitation)
  assert.equal(f.calls.length, 126)
  assert.deepEqual(f.calls[0], [read, threadArgs])
  assert.deepEqual(f.calls.at(-1), [read, { ...threadArgs, cursor: "before-124" }])
  assert.equal(reviewReply(sender, thread, body).expected_inbound_urn, messages[124].urn)
})

test("an accepted invitation without a provider conversation can be read but never marked or answered", async () => {
  const f = fixture([])
  const accepted = { ...row, urn: "", last_message: undefined, invitation_context: { ...invitation, note: "" } }
  const thread = await readThread(f.api, accepted)
  assert.equal(conversationPreview(accepted), "Invitation without a note")
  assert.deepEqual(thread.invitation_context, accepted.invitation_context)
  assert.deepEqual(thread.messages, [])
  assert.equal(replyMode(thread), undefined)
  assert.throws(() => reviewReply(sender, thread, body), /confirmed message/)
  await assert.rejects(() => markConversation(f.api, accepted, "done"), /tracked conversation/)
  assert.equal(f.calls.length, 0)
})

test("invitation provenance and provider identity separate the note without hiding a matching human message", async () => {
  const note = message(0, "outbound", { body: invitation.note })
  const sameText = message(1, "inbound", { body: invitation.note })
  const f = fixture([{ items: [sameText, note], invitation_context: invitation, inbox_complete: true },
    { items: [{ ...note, provenance: "invitation" }] }])
  const thread = await readThread(f.api, { ...row, invitation_context: { ...invitation, note: "Old text" } })
  assert.equal(thread.inbox_complete, true)
  assert.deepEqual(thread.messages, [sameText])
  assert.deepEqual(thread.invitation_context, invitation)
  assert.equal(conversationPreview({ ...row, invitation_context: invitation, last_message: note }), `Invitation: ${invitation.note}`)
  const onlyNote = await readThread(f.api, row)
  assert.equal(onlyNote.invitation_context?.provider_message_urn, note.urn)
  assert.equal(onlyNote.invitation_context?.note, note.body)
  assert.deepEqual(onlyNote.messages, [])
  assert.equal(replyMode(onlyNote), undefined)
})

test("unclassified, system and invitation entries never become a reply or authorize using an older message", async () => {
  const cases: [Message, string][] = [
    [message(4, "inbound", { kind: "unknown" }), "Unclassified"],
    [message(4, "outbound", { kind: "unknown" }), "Unclassified"],
    [message(4, "unknown"), "Unclassified"],
    [message(4, "outbound", { kind: "system" }), "System"],
    [message(4, "outbound", { provenance: "invitation" }), "Invitation"],
  ]
  for (const [latest, label] of cases) {
    const f = fixture([{ items: [latest, message(3)] }])
    const thread = await readThread(f.api, row)
    assert.equal(messageLabel(latest), label)
    assert.ok(conversationPreview({ ...row, last_message: latest }).startsWith(label))
    assert.equal(replyMode(thread), undefined)
    assert.throws(() => reviewReply(sender, thread, body), /Refresh/)
    assert.equal(f.calls.length, 1)
  }
})

test("history fails closed on wrong identities, incomplete pages and stale cursors", async () => {
  for (const entry of [{ ...message(3), conversation_urn: "other" }, { ...message(3), recipient_urn: "other" },
    { ...message(3), urn: "" }]) {
    const f = fixture([{ items: [entry] }])
    await assert.rejects(() => readThread(f.api, row), /Refresh/)
  }
  const loop = { items: [message(3)], next_cursor: "same" }
  await assert.rejects(() => readThread(fixture([loop, loop]).api, row), /repeated/)
  await assert.rejects(() => readThread(fixture([loop, refused("offline")]).api, row), { code: "offline" })
  const foreign = message(3, "outbound", { sender_urn: "other" })
  assert.equal(replyMode(await readThread(fixture([{ items: [foreign] }]).api, row)), undefined)
})

test("uncertain delivery reported by another client holds both replies and follow-ups until a fresh read", async () => {
  for (const direction of ["inbound", "outbound"] as const) {
    const newest = message(3, direction)
    const f = fixture([{ items: [newest] }, { items: [newest] }])
    const pending = [{ kind: "reply", body: "Prior message", state: "send_unknown", queued_at: when(2) }]
    const locked = await readThread(f.api, { ...row, pending })
    assert.equal(replyMode(locked), undefined)
    assert.throws(() => reviewReply(sender, locked, body), /uncertain/)
    const cleared = await readThread(f.api, { ...row, pending: [] })
    assert.equal(replyMode(cleared), direction === "inbound" ? "reply" : "follow-up")
    assert.deepEqual(f.calls, [[read, threadArgs], [read, threadArgs]])
  }
})

test("review is local, immutable and byte-exact; one explicit dispatch uses the saved key twice", async () => {
  const f = fixture([{ items: [message(3), message(2), message(1, "outbound")] }, queued])
  const thread = await readThread(f.api, row)
  assert.equal(replyMode(thread), "reply")
  const args = reviewReply(sender, thread, body)
  assert.deepEqual(args, normal)
  assert.ok(Object.isFrozen(args))
  assert.deepEqual(reviewReply(sender, thread, body, false), normal)
  assert.equal(f.calls.length, 1)
  thread.messages.push(message(4, "outbound"))
  thread.newest_urn = message(4).urn
  const saved = JSON.parse(JSON.stringify({ args, key }))
  assert.deepEqual(await dispatchReply(f.api, saved.args, saved.key), { state: "queued", receiptId: queued.reply_id, runId: queued.run_id })
  assert.deepEqual(f.calls, [[read, threadArgs], [submit, { ...normal, idempotency_key: key }, key]])
})

test("a reviewed follow-up uses the newest outbound anchor and only explicit learning consent", async () => {
  const newest = message(6, "outbound")
  const f = fixture([{ items: [newest, message(5, "outbound"), message(4)] }, queued])
  const thread = await readThread(f.api, row)
  assert.equal(replyMode(thread), "follow-up")
  const followUp = { ...account, conversation_urn: urn, body, expected_inbound_urn: "",
    additional_message: true, anchor_message_urn: newest.urn }
  assert.deepEqual(reviewReply(sender, thread, body), followUp)
  const approved = reviewReply(sender, thread, body, true)
  assert.deepEqual(approved, { ...followUp, voice_confirmation: true })
  assert.equal(f.calls.length, 1)
  await dispatchReply(f.api, approved, key)
  assert.deepEqual(f.calls, [[read, threadArgs], [submit, { ...followUp, voice_confirmation: true, idempotency_key: key }, key]])
})

test("blank, overlong or wrong-account drafts fail before approval; links and 1,000 UTF-16 units are valid", async () => {
  const f = fixture([{ items: [message(3)] }])
  const thread = await readThread(f.api, row)
  assert.throws(() => reviewReply(sender, thread, "\n  "), /Write/)
  assert.throws(() => reviewReply(sender, thread, "😀".repeat(500) + "x"), /1,000/)
  assert.equal(reviewReply(sender, thread, "😀".repeat(500)).body.length, 1000)
  assert.deepEqual(reviewReply(sender, thread, body, true), { ...normal, voice_confirmation: true })
  for (const wrong of [account, { ...sender, member_urn: "other" }, { ...sender, connection_id: "" }, { ...sender, can_send: false }]) {
    assert.throws(() => reviewReply(wrong, thread, body), /sender/)
  }
  assert.equal(f.calls.length, 1)
})

test("dispatch refuses a missing or invalid saved key, broken anchor, or unreviewed fields", async () => {
  const f = fixture([])
  for (const bad of ["", " ", "two keys", "k".repeat(129)]) {
    await assert.rejects(() => dispatchReply(f.api, normal, bad), /approval/)
  }
  for (const fields of [{ expected_inbound_urn: "" }, { additional_message: true, anchor_message_urn: "anchor" },
    { expected_inbound_urn: "", additional_message: true }, { anchor_message_urn: "anchor" }, { voice_confirmation: false },
    { attachments: [{}] }, { connection_id: "" }, { conversation_urn: "" }]) {
    await assert.rejects(() => dispatchReply(f.api, { ...normal, ...fields } as ReplyArgs, key), /Review/)
  }
  assert.equal(f.calls.length, 0)
})

test("a missing receipt, network failure or rejected opt-in never triggers a second submission", async () => {
  const incomplete: ({ reply_id?: string } | null)[] = [null, {}, { reply_id: "" }, { reply_id: "saved" }]
  for (const result of incomplete) {
    const f = fixture([result])
    const answer = await dispatchReply(f.api, normal, key)
    assert.equal(answer.state, "checking")
    assert.equal(answer.receiptId, result?.reply_id || undefined)
    assert.match(answer.detail ?? "", /uncertain/)
    assert.equal(f.calls.length, 1)
  }
  for (const code of ["offline", "invalid_response", "invalid_request", "duplicate_reply"]) {
    const f = fixture([refused(code)])
    const approved: ReplyArgs = { ...normal, voice_confirmation: true }
    await assert.rejects(() => dispatchReply(f.api, approved, key), { code })
    assert.deepEqual(f.calls, [[submit, { ...approved, idempotency_key: key }, key]])
  }
})

test("each poll only reads the approved receipt, and only confirmed delivery counts as sent", async () => {
  const status = { ...queued, conversation_urn: urn, expected_inbound_urn: normal.expected_inbound_urn }
  for (const [delivery, state] of Object.entries({ queued: "queued", sending: "submitted", sent: "sent", failed: "blocked",
    cancelled: "blocked", send_unknown: "checking", unknown: "checking", submitted: "checking" })) {
    const f = fixture([{ ...status, delivery, run_id: delivery === "failed" ? "" : status.run_id }])
    const answer = await pollReply(f.api, queued.reply_id, normal)
    assert.equal(answer.state, state)
    assert.equal(answer.receiptId, queued.reply_id)
    assert.deepEqual(f.calls, [[poll, { reply_id: queued.reply_id }]])
  }
  const followUp: ReplyArgs = { ...account, body, conversation_urn: urn, expected_inbound_urn: "",
    additional_message: true, anchor_message_urn: message(4).urn }
  const f = fixture([{ ...status, delivery: "sent", expected_inbound_urn: "" }])
  assert.equal((await pollReply(f.api, queued.reply_id, followUp)).state, "sent")
})

test("a mismatched, missing, unresolved or unreadable receipt leaves delivery uncertain", async () => {
  const sent = { ...queued, conversation_urn: urn, expected_inbound_urn: normal.expected_inbound_urn, delivery: "sent" }
  for (const result of [null, {}, { ...sent, reply_id: "another" }, { ...sent, run_id: "" }, { ...sent, conversation_urn: "other" },
    { ...sent, expected_inbound_urn: "" }, { ...sent, delivery: "send_unknown", resolved_by_owner: { outcome: "sent" } }]) {
    const f = fixture([result])
    const answer = await pollReply(f.api, queued.reply_id, normal)
    assert.equal(answer.state, "checking")
    assert.equal(answer.receiptId, queued.reply_id)
    assert.equal(f.calls.length, 1)
  }
  const f = fixture([refused("offline")])
  assert.equal((await pollReply(f.api, "")).state, "checking")
  await assert.rejects(() => pollReply(f.api, queued.reply_id), { code: "offline" })
  assert.deepEqual(f.calls, [[poll, { reply_id: queued.reply_id }]])
})

test("a reply receipt keeps the original run through conflicting and incomplete status reads", async () => {
  const status = { ...queued, conversation_urn: urn, expected_inbound_urn: normal.expected_inbound_urn }
  const f = fixture([{ ...status, delivery: "sent", run_id: "unrelated" }, { ...status, delivery: "failed", run_id: "" },
    { ...status, delivery: "send_unknown" }, { ...status, delivery: "sent" }])
  for (const state of ["checking", "checking", "checking", "sent"]) {
    const receipt = await pollReply(f.api, queued.reply_id, normal, queued.run_id)
    assert.equal(receipt.runId, queued.run_id)
    assert.equal(receipt.receiptId, queued.reply_id)
    assert.equal(receipt.state, state)
  }
  assert.deepEqual(f.calls, Array(4).fill([poll, { reply_id: queued.reply_id }]))
})

test("mark done and waiting on you use the mark field and reflect the server's mark without mutating the old row", async () => {
  const marked = { sender_urn: sender.member_urn, conversation_urn: urn, message_urn: message(3).urn,
    conversation_state_at: when(4), conversation_state_by: "Owner", changed: true }
  const f = fixture([{ ...marked, conversation_state: "done" }, { ...marked, conversation_state: "waiting_on_us", changed: false }])
  const done = await markConversation(f.api, row, "done")
  assert.equal(done.conversation_state, "done")
  assert.equal(done.needs_reply, false)
  assert.equal(done.conversation_state_by, "Owner")
  assert.equal(row.needs_reply, true)
  assert.deepEqual(inboxCounts([done]), { "Needs reply": 0, All: 1, "Meeting booked": 0, "Waiting on them": 0 })
  const waiting = await markConversation(f.api, done, "waiting_on_us")
  assert.deepEqual(inboxCounts([waiting]), { "Needs reply": 1, All: 1, "Meeting booked": 0, "Waiting on them": 0 })
  assert.deepEqual(f.calls, ["done", "waiting_on_us"].map(value =>
    [mark, { sender_urn: sender.member_urn, conversation_urn: urn, mark: value }]))
  const mismatch = fixture([{ ...marked, conversation_urn: "other", conversation_state: "done" }])
  await assert.rejects(() => markConversation(mismatch.api, row, "done"), /Refresh/)
})

test("explicit refresh asks once for a manual check and reads every stored page without forcing a sync", async () => {
  const f = fixture([{ state: "queued", run_id: "check" }, { items: [], next_cursor: "more" }, { items: [row] }], [sync, manual, list])
  const result = await refreshInbox(f.api, sender)
  assert.equal(result.mode, "manual")
  assert.match(result.notice, /underway/)
  assert.deepEqual(result.conversations, [row])
  assert.equal(f.discoveries(), 1)
  assert.deepEqual(f.calls, [[manual, account], [list, listArgs], [list, { ...listArgs, cursor: "more" }]])
})

test("an absent or disabled manual tool and missing account permission fall back to the scheduled check", async () => {
  for (const code of ["", "insufficient_scope", "missing_scope", "not_found", "activity_disabled", "admin_required"]) {
    const f = fixture([...(code ? [refused(code)] : []), { run_id: "next", reason: "scheduled", due_at: when(120) },
      { items: [row] }], code ? [manual, sync, list] : [sync, list])
    const result = await refreshInbox(f.api, sender)
    assert.equal(result.mode, "sync")
    assert.match(result.notice, /scheduled/)
    assert.deepEqual(result.conversations, [row])
    assert.deepEqual(f.calls, [...(code ? [[manual, account]] : []), [sync, account], [list, listArgs]])
  }
})

test("server cooldowns, budget limits and uncertain refreshes use stored conversations without another check", async () => {
  for (const result of [{ state: "blocked", reason: "tracking_disabled" }, { state: "ready", available_at: when(900) },
    { state: "partial", reason: "manual_daily_limit" }, { state: "partial", reason: "provider_cooldown" },
    refused("rate_limited"), refused("offline")]) {
    const f = fixture([result, { items: [row] }], [manual, sync, list])
    const refreshed = await refreshInbox(f.api, sender)
    assert.equal(refreshed.mode, "stored")
    assert.match(refreshed.notice, /stored/)
    assert.doesNotMatch(refreshed.notice, /private/)
    assert.deepEqual(f.calls, [[manual, account], [list, listArgs]])
  }
  const stored = fixture([{ items: [row] }], [list])
  assert.equal((await refreshInbox(stored.api, sender)).mode, "stored")
  assert.deepEqual(stored.calls, [[list, listArgs]])
  const disabled = fixture([refused("activity_disabled"), { items: [row] }], [sync, list])
  assert.equal((await refreshInbox(disabled.api, sender)).mode, "stored")
  assert.deepEqual(disabled.calls, [[sync, account], [list, listArgs]])
  const expired = fixture([refused("signed_out")], [manual, sync, list])
  await assert.rejects(() => refreshInbox(expired.api, sender), { code: "signed_out" })
  assert.deepEqual(expired.calls, [[manual, account]])
})

test("known refusals have plain next steps while transport failures and arbitrary text stay unclassified", () => {
  const cases = { duplicate_reply: /Check its delivery/, additional_message_unanswered: /Wait.*reply/, outside_window: /working hours/,
    weekly_invitation_limit: /weekly invitation limit/, insufficient_scope: /Sign in again/, ended_approval: /renew approval/,
    activity_conflict: /Refresh/, sender_paused: /Review/, account_forbidden: /permission/, missing_scope: /sign in again/ }
  for (const [code, pattern] of Object.entries(cases)) {
    const detail = classifyRefusal(refused(code)) ?? ""
    assert.match(detail, pattern)
    assert.doesNotMatch(detail, /private|_/)
  }
  assert.equal(classifyRefusal({ code: "activity_conflict", reasons: ["additional_message_unanswered"] }),
    classifyRefusal(refused("additional_message_unanswered")))
  for (const error of [null, "duplicate_reply", new Error("duplicate_reply"), { code: "__proto__" }, { code: "constructor" },
    refused("offline"), refused("timeout"), refused("invalid_response"), refused("send_unknown"), refused("charge_pending")]) {
    assert.equal(classifyRefusal(error), undefined)
  }
})

import { Folder } from "../gui/core/ledger.ts"
import { blank, lockActivation, lockReply, lockRows, pendingReply, QueueStore, settleRows, validFile } from "../gui/core/queue.ts"
import type { Activation, Card, Files, Queue } from "../gui/core/queue.ts"
import { citedSignal, confirmedCount, reconcileEnrollment, reconcileSequence, reviewEnrollment, submitEnrollment } from "../gui/adapter.ts"

const queuePath = ".opencode/smore-linkedin-queue.json"
const workspace = "workspace-a"

function queueDisk() {
  const files = new Map<string, string>()
  const disk = {
    async StatAsync(path: string) { return { exists: files.has(path), isDir: false, size: 0, modified: 0 } },
    async ReadFileAsync(path: string) { return { text: files.get(path) } },
    async WriteFileAsync(path: string, value: string | Uint8Array) {
      files.set(path, String(value))
      return { ok: true }
    },
  }
  function folder(session = workspace, current = () => true) {
    return Folder<Files>(disk, "smore-linkedin", session, current, (value, kind) => validFile(value, kind, citedSignal))
  }
  async function open(session = workspace, current = () => true) {
    const file = folder(session, current)
    const store = QueueStore(queue => file.write("queue", queue), current, () => {})
    store.start(await file.read("queue", blank()))
    return store
  }
  function saved(session = workspace): Queue {
    const source = files.get(queuePath)
    assert.ok(source)
    const data = JSON.parse(source)
    assert.equal(data.version, 1)
    return data.sessions[session]
  }
  return { disk, files, folder, open, saved }
}

async function clickReply(store: ReturnType<typeof QueueStore>, api: Contract, id: string, args: ReplyArgs = normal) {
  await store.update(q => lockReply(q, id, args))
  return dispatchReply(api, args, id)
}

function leadCard(row_id: string, connection_id = sender.connection_id): Card {
  return { row_id, connection_id, profile_url: `https://www.linkedin.com/in/${row_id}/`, name: row_id,
    headline: "Designer", company: "Oak", signal_type: "hiring", signal_summary: "Oak has an open design role.",
    source_url: "https://oak.example/jobs", observed_at: when(0), invitation_note: `  Hello ${row_id}.\n`,
    first_message: `Thanks, ${row_id}.`, state: "new", detail: "" }
}

function enrollment(id: string, ...cards: Card[]) {
  return { idempotency_key: id, connection_id: cards[0].connection_id, account_campaign_id: "campaign",
    expected_revision: 3, policy_revision: 2, track_until: when(900),
    rows: cards.map(({ row_id, profile_url, invitation_note, first_message }) =>
      ({ row_id, profile_url, invitation_note, first_message })) }
}

function activation(): Activation {
  return { sender: sender.connection_id, revision: 6, state: "checking", detail: "", key: "activation:6",
    request: { defaults_revision: 6, account_ids: [sender.connection_id] },
    review: { sender: { ...sender, display_name: "Pat" }, defaults_revision: 6, steps: ["after_accept"],
      person_id: "c275a6b0-b065-4e9a-bebb-9fa31f572d57", after_accept_delay_seconds: 0, follow_up_delay_seconds: 3600,
      templates: { after_accept: "Thanks, {first_name}." }, previews: { after_accept: "Thanks, Sam." } } }
}

test("One draft edit copies only its card and leaves the original queue intact if saving fails", async () => {
  const memory = queueDisk()
  const store = await memory.open()
  await store.update(q => {
    q.cards = [leadCard("first"), leadCard("second")]
    q.cards[0].list = { id: "design", name: "Design", member: sender.member_urn }
    q.cards[0].campaign = { id: "winter", name: "Winter" }
  })
  const initial = store.value
  await store.updateCard("first", card => {
    assert.ok(card?.list && card.campaign)
    card.list.name = "Design leaders"
    card.campaign.name = "Winter prospects"
    card.crm = "Open"
  })
  assert.equal(initial.cards[0].list?.name, "Design")
  assert.equal(initial.cards[0].campaign?.name, "Winter")
  assert.equal(initial.cards[0].crm, undefined)
  assert.equal(initial.cards[1], store.value.cards[1])
  assert.deepEqual(memory.saved(), store.value)
  const saved = store.value
  memory.disk.WriteFileAsync = async () => ({ ok: false })
  await assert.rejects(store.updateCard("first", card => {
    assert.ok(card?.list)
    card.list.name = "Unsaved"
    card.crm = "Unqualified"
    card.state = "skipped"
  }), /save/)
  assert.equal(store.value, saved)
  assert.equal(store.value.cards[0].crm, "Open")
  assert.deepEqual(memory.saved(), saved)
  assert.equal(store.available, false)
})

test("Contact status edits keep the draft list and pending approvals intact on success and failure", async () => {
  const memory = queueDisk()
  const store = await memory.open()
  const contact = { connection: "selected", member: "member-a", contact: "one", status: "Working" as const }
  const other = { ...contact, member: "member-b" }
  await store.update(q => {
    q.cards = [leadCard("first")]
    q.statuses = [contact, other]
    lockReply(q, key, normal)
  })
  const before = store.value
  const updated = { ...contact, status: "Qualified" as const }
  await store.updateContact(updated)
  assert.equal(store.value.cards, before.cards)
  assert.equal(store.value.replies, before.replies)
  assert.deepEqual(before.statuses, [contact, other])
  assert.deepEqual(memory.saved().statuses, [other, updated])
  const saved = store.value
  memory.disk.WriteFileAsync = async () => ({ ok: false })
  await assert.rejects(store.updateContact(contact), /save/)
  assert.equal(store.value, saved)
  assert.deepEqual(memory.saved(), saved)
  assert.equal((await memory.open()).value.replies[0].receipt.state, "checking")
})

test("Reloaded drafts share identical list and campaign details until an edit, preserving different names and members", async () => {
  const memory = queueDisk()
  const store = await memory.open()
  await store.update(q => {
    q.cards = ["first", "second", "third"].map((id, i) => ({
      ...leadCard(id),
      list: { id: "design", name: "Design", member: i === 2 ? "another-member" : sender.member_urn },
      campaign: { id: "winter", name: i === 2 ? "Renamed" : "Winter" },
    }))
  })
  const reloaded = await memory.open()
  const [first, second, third] = reloaded.value.cards
  assert.equal(first.list, second.list)
  assert.equal(first.campaign, second.campaign)
  assert.notEqual(first.list, third.list)
  assert.notEqual(first.campaign, third.campaign)
  await reloaded.updateCard("first", row => {
    assert.ok(row?.list && row.campaign)
    row.list.name = "Revised list"
    row.campaign.name = "Revised campaign"
  })
  assert.deepEqual(reloaded.value.cards.slice(1), [second, third])
  assert.equal(second.list?.name, "Design")
  assert.equal(second.campaign?.name, "Winter")
  await reloaded.update(q => {
    q.cards[1].list!.name = "Second list"
    q.cards[1].campaign!.name = "Second campaign"
  })
  const saved = memory.saved()
  assert.deepEqual(saved.cards.map(c => c.list?.name), ["Revised list", "Second list", "Design"])
  assert.deepEqual(saved.cards.map(c => c.campaign?.name), ["Revised campaign", "Second campaign", "Renamed"])
  assert.equal(saved.cards[2].list?.member, "another-member")
  assert.deepEqual((await memory.open()).value, saved)
})

test("two simultaneous clicks wait for the durable reply lock and only the first can dispatch", async () => {
  const memory = queueDisk(), store = await memory.open(), f = fixture([queued])
  const write = memory.disk.WriteFileAsync
  let writing!: () => void, release!: () => void
  const started = new Promise<void>(resolve => { writing = resolve })
  const resume = new Promise<void>(resolve => { release = resolve })
  memory.disk.WriteFileAsync = async (path, data) => {
    writing()
    await resume
    return write(path, data)
  }
  const clicks = Promise.allSettled([clickReply(store, f.api, key), clickReply(store, f.api, "second")])
  await started
  assert.deepEqual(store.value, blank())
  assert.equal(memory.files.size, 0)
  assert.deepEqual(f.calls, [])
  release()
  const outcomes = await clicks
  assert.deepEqual(outcomes.map(result => result.status), ["fulfilled", "rejected"])
  assert.deepEqual(memory.saved().replies, [{ key, args: normal, receipt: { state: "checking" } }])
  assert.deepEqual(f.calls, [[submit, { ...normal, idempotency_key: key }, key]])
  const restart = await memory.open()
  await assert.rejects(clickReply(restart, f.api, "after-restart"), /approval/)
  assert.equal(f.calls.length, 1)
  assert.equal(restart.available, true)
})

test("storage failure or a session change during a save prevents dispatch and requires a fresh read", async () => {
  for (const failure of ["unsaved", "lost acknowledgement", "session changed"]) {
    let active = true
    const memory = queueDisk(), store = await memory.open(workspace, () => active), f = fixture([])
    const write = memory.disk.WriteFileAsync
    memory.disk.WriteFileAsync = async (path, data) => {
      if (failure === "unsaved") return { ok: false }
      const saved = await write(path, data)
      if (failure === "lost acknowledgement") throw new Error(failure)
      active = false
      return saved
    }
    await assert.rejects(clickReply(store, f.api, key), /save|acknowledgement|Session changed/)
    assert.equal(store.available, false)
    assert.deepEqual(store.value, blank())
    memory.disk.WriteFileAsync = write
    await assert.rejects(clickReply(store, f.api, "again"), /Reload/)
    const restart = await memory.open()
    if (failure === "unsaved") assert.deepEqual(restart.value, blank())
    else {
      assert.equal(pendingReply(restart.value, sender.connection_id, urn)?.key, key)
      await assert.rejects(clickReply(restart, f.api, "again"), /approval/)
    }
    assert.deepEqual(f.calls, [])
  }
})

test("failed receipt storage leaves the last checking lock on disk even when the service accepted the reply", async () => {
  const memory = queueDisk(), store = await memory.open(), f = fixture([queued])
  const receipt = await clickReply(store, f.api, key)
  const saved = memory.files.get(queuePath)
  memory.disk.WriteFileAsync = async () => ({ ok: false })
  await assert.rejects(store.update(q => { q.replies[0].receipt = receipt }), /save/)
  assert.equal(store.available, false)
  assert.equal(memory.files.get(queuePath), saved)
  const restart = await memory.open()
  assert.deepEqual(restart.value.replies[0].receipt, { state: "checking" })
  await assert.rejects(clickReply(restart, f.api, "edited", { ...normal, body: "Different text" }), /approval/)
  assert.equal(f.calls.length, 1)
})

test("workspace saves preserve each other and a stale writer cannot overwrite or dispatch past another window's lock", async () => {
  const memory = queueDisk(), f = fixture([queued])
  const [first, stale, second] = await Promise.all([memory.open(), memory.open(), memory.open("workspace-b")])
  const other = { ...normal, body: "Private to B" }
  await Promise.all([clickReply(first, f.api, key), second.update(q => lockReply(q, key, other))])
  assert.equal(memory.saved().replies[0].args.body, body)
  assert.equal(memory.saved("workspace-b").replies[0].args.body, other.body)
  const before = memory.files.get(queuePath)
  await assert.rejects(clickReply(stale, f.api, "stale"), /changed/)
  assert.equal(stale.available, false)
  assert.equal(memory.files.get(queuePath), before)
  assert.equal(f.calls.length, 1)
  assert.deepEqual((await memory.open()).value, first.value)
  assert.deepEqual((await memory.open("workspace-b")).value, second.value)
  assert.deepEqual((await memory.open("workspace-c")).value, blank())
})

test("pending replies are isolated by sender and conversation, and a confirmed reply cannot replay after restart", async () => {
  const memory = queueDisk(), store = await memory.open()
  const second = { ...normal, connection_id: "another" }
  const followUp: ReplyArgs = { ...account, conversation_urn: "other-thread", body, expected_inbound_urn: "",
    additional_message: true, anchor_message_urn: message(4).urn, voice_confirmation: true }
  await store.update(q => {
    lockReply(q, key, normal)
    lockReply(q, "second", second)
    lockReply(q, "follow-up", followUp)
  })
  const restart = await memory.open()
  assert.deepEqual(pendingReply(restart.value, sender.connection_id, "other-thread")?.args, followUp)
  assert.equal(pendingReply(restart.value, "another", urn)?.key, "second")
  assert.equal(pendingReply(restart.value, "another", "other-thread"), undefined)
  for (const state of ["queued", "submitted", "sent"] as const) {
    await restart.update(q => {
      const locked = pendingReply(q, sender.connection_id, urn)
      assert.ok(locked)
      locked.receipt = { state, receiptId: queued.reply_id, runId: queued.run_id }
    })
    await assert.rejects(restart.update(q => lockReply(q, "replay", normal)), /approval/)
  }
  const settled = await memory.open()
  assert.equal(pendingReply(settled.value, sender.connection_id, urn), undefined)
  await assert.rejects(settled.update(q => lockReply(q, "after-restart", normal)), /approval/)
  const reordered = { body: normal.body, conversation_urn: urn, expected_inbound_urn: normal.expected_inbound_urn,
    connection_id: sender.connection_id, voice_confirmation: true as const }
  await assert.rejects(settled.update(q => lockReply(q, "reordered", reordered)), /approval/)
  await assert.rejects(settled.update(q => lockReply(q, "edited", { ...normal, body: "Reworded" })), /approval/)
  await settled.update(q => lockReply(q, "new-inbound", { ...normal, expected_inbound_urn: message(7).urn }))
  assert.equal(pendingReply(settled.value, sender.connection_id, urn)?.key, "new-inbound")
  assert.equal(pendingReply(settled.value, "another", urn)?.key, "second")
})

test("row approval compares every sender, profile and exact hook before committing any part of a batch", async () => {
  const memory = queueDisk(), store = await memory.open()
  const a = leadCard("one"), b = leadCard("two"), other = leadCard("three", "another")
  await store.update(q => { q.cards.push(a, b, other) })
  const before = memory.files.get(queuePath)
  for (const wrong of [a, other, leadCard("missing"), { ...b, invitation_note: b.invitation_note.trim() },
    { ...b, first_message: b.first_message + " " }, { ...b, profile_url: a.profile_url }]) {
    await assert.rejects(store.update(q => lockRows(q, key, enrollment(key, a, wrong), sender.member_urn)), /approval/)
    assert.deepEqual(store.value.cards, [a, b, other])
    assert.equal(memory.files.get(queuePath), before)
  }
  await assert.rejects(store.update(q => lockRows(q, key, enrollment("wrong-key", a, b), sender.member_urn)), /approval/)
  const exact = enrollment(key, b, a)
  await assert.rejects(store.update(q => lockRows(q, key, exact, "")), /approval/)
  await store.update(q => lockRows(q, key, exact, sender.member_urn))
  const restart = await memory.open()
  assert.deepEqual(restart.value.enrollments, [{ key, sender_urn: sender.member_urn, request: exact, ids: ["two", "one"] }])
  assert.deepEqual(restart.value.cards.map(c => c.state), ["checking", "checking", "new"])
  await assert.rejects(restart.update(q => lockRows(q, "again", enrollment("again", a), sender.member_urn)), /approval/)
})

test("the saved enrollment binds the exact contact fields included in the review", async () => {
  const memory = queueDisk(), store = await memory.open()
  const card = { ...leadCard("sam"), first_name: "Sam" }
  await store.update(q => q.cards.push(card))
  const request = enrollment(key, card)
  const row = { ...request.rows[0], first_name: "Sam", company: card.company }
  for (const wrong of [request.rows[0], { ...row, company: "Pine" }, { ...row, first_name: "Changed" }, { ...row, title: "Unknown" }]) {
    await assert.rejects(store.update(q => lockRows(q, key, { ...request, rows: [wrong] }, sender.member_urn)), /approval/)
  }
  await store.update(q => lockRows(q, key, { ...request, rows: [row] }, sender.member_urn))
  assert.deepEqual((await memory.open()).value.enrollments[0].request.rows, [row])
})

test("settlement matches key and row ID, leaves gaps checking and cannot rewrite a terminal result", async () => {
  const memory = queueDisk(), store = await memory.open()
  const a = leadCard("one"), b = leadCard("two"), c = leadCard("three"), other = leadCard("four", "another")
  await store.update(q => {
    q.cards.push(a, b, c, other)
    lockRows(q, key, enrollment(key, c, a, b), sender.member_urn)
    lockRows(q, "another-batch", enrollment("another-batch", other), "another-member")
  })
  const added = { row_id: a.row_id, state: "enrolled" as const, detail: "Enrolled" }
  await assert.rejects(store.update(q => settleRows(q, key, [added, { ...added, state: "blocked" }])), /approval/)
  assert.ok(memory.saved().cards.every(card => card.state === "checking"))
  await store.update(q => settleRows(q, key, [
    { row_id: b.row_id, state: "skipped", detail: "Already active" }, { ...added, row_id: other.row_id }, added,
  ]))
  const restart = await memory.open()
  assert.deepEqual(restart.value.cards.map(card => card.state), ["enrolled", "skipped", "checking", "checking"])
  await restart.update(q => settleRows(q, key, [
    { ...added, state: "blocked", detail: "Late result" }, { ...added, row_id: c.row_id, state: "blocked", detail: "Stopped" },
  ]))
  assert.deepEqual(memory.saved().cards.map(card => [card.state, card.detail]), [
    ["enrolled", "Enrolled"], ["skipped", "Already active"], ["blocked", "Stopped"], ["checking", ""],
  ])
})

test("a recovered batch reconciles only against the matching account campaign, recipient ID, profile and reviewed copy", async () => {
  const memory = queueDisk(), store = await memory.open(), card = leadCard("sam")
  await store.update(q => {
    q.cards.push(card)
    lockRows(q, key, enrollment(key, card), sender.member_urn)
  })
  const restart = await memory.open()
  const saved = restart.value.enrollments[0]
  const connection = { connections: [{ ...sender, status: "connected" }] }
  const replaced = fixture([{ connections: [{ ...connection.connections[0], member_urn: "another" }] }])
  const unresolved = await reconcileEnrollment(replaced.api, saved.request, saved.sender_urn)
  assert.deepEqual(unresolved.map(r => r.state), ["checking"])
  assert.deepEqual(replaced.calls, [["smore_list_linkedin_connections", {}]])
  const campaign = { ...account, sender_urn: sender.member_urn, status: "active", id: "campaign", name: "Oak",
    revision: 4, follow_up_delay_seconds: 0 }
  const match = { row_id: card.row_id, person: { linkedin_url: card.profile_url }, batch_id: "batch",
    batch_enrollment_id: "enrollment", first_message: card.first_message, invitation_note: card.invitation_note, state: "invite_sent" }
  for (const change of [{ sender_urn: "foreign" }, { connection_id: "another" }, { id: "other-campaign" }]) {
    const f = fixture([connection, { items: [{ ...campaign, ...change }] }])
    const result = await reconcileEnrollment(f.api, saved.request, saved.sender_urn)
    assert.deepEqual(result.map(r => r.state), ["checking"])
    assert.deepEqual(f.calls.map(call => call[0]), ["smore_list_linkedin_connections", "smore_list_linkedin_account_campaigns"])
  }
  for (const change of [{ row_id: "other" }, { person: { linkedin_url: leadCard("elsewhere").profile_url } },
    { invitation_note: "Changed" }, { first_message: "Changed" }, { batch_enrollment_id: "" }, { status: "send_unknown" }, {}]) {
    const f = fixture([connection, { items: [campaign] }, { items: [{ ...match, ...change }] }])
    const result = await reconcileEnrollment(f.api, saved.request, saved.sender_urn)
    await restart.update(q => settleRows(q, saved.key, result))
    assert.equal(memory.saved().cards[0].state, Object.keys(change).length ? "checking" : "enrolled")
    assert.deepEqual(f.calls.map(call => call[0]), ["smore_list_linkedin_connections", "smore_list_linkedin_account_campaigns",
      "smore_list_linkedin_campaign_recipients"])
  }
})

test("activation locks retain the reviewed defaults, local key and account across restart; recovery only reads", async () => {
  const memory = queueDisk(), store = await memory.open(), locked = activation()
  await store.update(q => { q.activations.push(locked) })
  const restart = await memory.open()
  const saved = restart.value.activations[0]
  assert.deepEqual(saved, locked)
  assert.ok(saved.request)
  const active = { account_id: sender.connection_id, sender_urn: sender.member_urn, defaults_revision: 6,
    status: "active", inherits: true, exceptions: null }
  const connected = { ...sender, status: "connected" }
  const listing = { connections: [connected] }
  const check = ["smore_list_linkedin_connections", {}]
  const reads = [check, ["smore_get_linkedin_account_automation", account]]
  for (const change of [{ account_id: "another" }, { sender_urn: "other" }, { defaults_revision: 5 }, { inherits: false }, {}]) {
    const f = fixture([listing, { ...active, ...change }, listing])
    const result = await reconcileSequence(f.api, saved.request, saved.review.sender)
    assert.equal(result.state, Object.keys(change).length ? "checking" : "applied")
    assert.deepEqual(f.calls, Object.keys(change).length ? reads : [...reads, check])
    assert.deepEqual(memory.saved().activations, [locked])
  }
  for (const last of [new Error("Offline"), { connections: [] }, ...[
    { status: "disconnected" }, { connection_id: "other" }, { member_urn: "foreign" }, { display_name: "Renamed" },
  ].map(change => ({ connections: [{ ...connected, ...change }] }))]) {
    const f = fixture([listing, active, last])
    const result = await reconcileSequence(f.api, saved.request, saved.review.sender)
    assert.equal(result.state, "checking")
    assert.deepEqual(f.calls, [...reads, check])
    assert.deepEqual(memory.saved().activations, [locked])
  }
})

test("concurrent activation clicks lock one exact revision and refuse changes while checking", async () => {
  const memory = queueDisk(), store = await memory.open()
  const { request, key: saved, ...base } = activation()
  assert.ok(request && saved)
  const card: Activation = { ...base, state: "new" }
  await store.update(q => { q.activations.push(card) })
  await assert.rejects(store.update(q => lockActivation(q, card, saved, { ...request, account_ids: ["other"] })), /approval/)
  await assert.rejects(store.update(q => lockActivation(q, card, saved, { ...request, defaults_revision: 3 })), /approval/)
  const first = store.update(q => lockActivation(q, card, saved, request))
  const second = store.update(q => lockActivation(q, card, "another", request))
  assert.deepEqual((await Promise.allSettled([first, second])).map(r => r.status), ["fulfilled", "rejected"])
  const restart = await memory.open()
  const next = { ...card, revision: 7, review: { ...card.review, defaults_revision: 7 } }
  await restart.update(q => { q.activations.push(next) })
  await assert.rejects(restart.update(q => lockActivation(q, next, "new", { ...request, defaults_revision: 7 })), /approval/)
  assert.deepEqual(memory.saved().activations, [activation(), next])
})

test("an existing approved batch locks only the adopted rows with skip_active and never adds new invitations", async () => {
  const memory = queueDisk(), store = await memory.open(), card = leadCard("one")
  await store.update(q => { q.cards.push(card) })
  const request = { connection_id: card.connection_id, existing_batch_id: "batch", name: "Oak", skip_active: true,
    idempotency_key: key, rows: [{ row_id: card.row_id, first_message: card.first_message }] }
  await assert.rejects(store.update(q => lockRows(q, key, { ...request, skip_active: false }, sender.member_urn)), /approval/)
  await assert.rejects(store.update(q => lockRows(q, key, { ...request, rows: [
    { ...request.rows[0], invitation_note: "unapproved" },
  ] }, sender.member_urn)), /approval/)
  await store.update(q => lockRows(q, key, request, sender.member_urn))
  assert.deepEqual((await memory.open()).value.enrollments, [{ key, sender_urn: sender.member_urn, request, ids: ["one"] }])
})

test("damaged enrollment links, duplicate approval keys, incomplete activation locks and unverified sent receipts fail on load", async () => {
  const memory = queueDisk(), store = await memory.open(), card = leadCard("sam")
  await store.update(q => {
    q.cards.push(card)
    lockRows(q, "enroll", enrollment("enroll", card), sender.member_urn)
    q.activations.push(activation())
    lockReply(q, key, normal)
  })
  const original = memory.saved()
  const corruptions: ((q: Queue) => void)[] = [
    q => { q.cards[0].source_url = "" }, q => { q.cards[0].key = "different" }, q => { q.cards.length = 0 },
    q => { q.enrollments[0].ids[0] = "other" }, q => { q.enrollments[0].request.idempotency_key = "other" },
    q => { q.enrollments[0].sender_urn = "" },
    q => { q.cards[0].restage = true }, q => { q.activations[0].restage = true },
    q => { q.enrollments[0].request.connection_id = "other" }, q => { q.cards[0].profile_url = leadCard("other").profile_url },
    q => { q.cards[0].invitation_note += " " }, q => { q.cards[0].first_message += " " },
    q => { q.activations[0].request!.account_ids = ["other"] }, q => { q.activations[0].request!.defaults_revision = 7 },
    q => { q.activations[0].request!.idempotency_key = "unused" }, q => { q.activations[0].review.previews = {} },
    q => { q.activations[0].sender = "different" }, q => { q.activations[0].revision++ },
    q => { delete q.activations[0].key }, q => { delete q.activations[0].request },
    q => { q.activations[0].state = "new" }, q => { q.activations[0].review.templates = {} },
    q => { q.activations[0].key = "enroll" }, q => { q.replies[0].key = "activation:6" },
    q => { q.replies[0].receipt = { state: "sent", receiptId: " " } },
    q => { q.replies[0].receipt = { state: "sent", receiptId: queued.reply_id } },
    q => { q.replies[0].receipt = { state: "queued", runId: queued.run_id } },
    q => { q.replies[0].receipt = { state: "checking", runId: " " } },
  ]
  for (const damage of corruptions) {
    const copy: Queue = JSON.parse(JSON.stringify(original))
    damage(copy)
    const raw = JSON.stringify({ version: 1, sessions: { [workspace]: copy } })
    memory.files.set(queuePath, raw)
    await assert.rejects(memory.open(), /Invalid saved data/)
    assert.equal(memory.files.get(queuePath), raw)
  }
})

test("local approvals and receipts supply no learning count; only the selected sender's confirmed total does", async () => {
  const memory = queueDisk(), store = await memory.open(), card = leadCard("sam")
  await store.update(q => {
    q.cards.push(card)
    lockRows(q, "enroll", enrollment("enroll", card), sender.member_urn)
    settleRows(q, "enroll", [{ row_id: card.row_id, state: "enrolled", detail: "Accepted" }])
    lockReply(q, key, { ...normal, voice_confirmation: true })
  })
  const other = { connection_id: "another", confirmed_linkedin_sends_count: 500 }
  for (const state of ["checking", "queued", "submitted", "sent"] as const) {
    await store.update(q => { q.replies[0].receipt = { state, receiptId: queued.reply_id, runId: queued.run_id } })
    const saved = (await memory.open()).value
    assert.equal(confirmedCount([...saved.cards, ...saved.replies, other], sender.connection_id), 0)
  }
  assert.equal(confirmedCount({ connections: [other, { ...sender, confirmed_linkedin_sends_count: 1 }] }, sender.connection_id), 1)
})

test("overlapping enrollment approvals dispatch one persisted batch and leave the other selection untouched on timeout", async () => {
  const memory = queueDisk(), store = await memory.open()
  const a = leadCard("one"), b = leadCard("two"), common = leadCard("shared")
  await store.update(q => { q.cards.push(a, b, common) })
  const reads: Record<string, unknown> = {
    smore_list_linkedin_connections: { connections: [{ ...sender, status: "connected" }] },
    smore_get_linkedin_activity_policy: { ...account, sender_urn: sender.member_urn, revision: 2, enabled: true,
      invitation_note_limit: 200, time_zone: "UTC", windows: [{ day: 1, start: "09:00", end: "17:00" }],
      daily_limit: 50, weekly_invitation_limit: 20 },
    smore_list_linkedin_account_campaigns: { items: [{ ...account, sender_urn: sender.member_urn, id: "campaign",
      status: "active", name: "Oak", revision: 3, follow_up_delay_seconds: 0 }] },
    smore_list_linkedin_people: { items: [] },
  }
  const attempts: { id?: string; args: Record<string, unknown>; saved: Queue }[] = []
  const api: Contract = {
    async tools() { return [] },
    async call<T>(name: string, args: Record<string, unknown>, id?: string): Promise<T> {
      if (name === "smore_append_linkedin_campaign") {
        attempts.push({ id, args, saved: memory.saved() })
        throw refused("offline")
      }
      assert.ok(Object.hasOwn(reads, name), `Unexpected call to ${name}`)
      return reads[name] as T
    },
  }
  const reviews = await Promise.all([a, b].map(card => reviewEnrollment(api, sender.connection_id, [card, common])))
  const outcomes = await Promise.allSettled(reviews.map((review, i) => submitEnrollment(api, review, `batch-${i}`,
    (id, args) => store.update(q => lockRows(q, id, args, review.sender.member_urn)),
    (id, results) => store.update(q => settleRows(q, id, results)))))
  assert.deepEqual(outcomes.map(result => result.status).sort(), ["fulfilled", "rejected"])
  assert.equal(attempts.length, 1)
  const attempt = attempts[0]
  const ids = (attempt.args.rows as { row_id: string }[]).map(r => r.row_id)
  assert.equal(ids.length, 2)
  assert.ok(ids.includes(common.row_id))
  assert.equal(attempt.id, attempt.args.idempotency_key)
  assert.deepEqual(attempt.saved.enrollments, [{ key: attempt.id, sender_urn: sender.member_urn, request: attempt.args, ids }])
  const restart = await memory.open()
  for (const queue of [attempt.saved, restart.value]) {
    for (const card of queue.cards) {
      assert.equal(card.state, ids.includes(card.row_id) ? "checking" : "new")
      assert.equal(card.key, ids.includes(card.row_id) ? attempt.id : undefined)
    }
  }
})

test("an external edit after a persisted lock stops a stale settlement from replacing the newer queue", async () => {
  const memory = queueDisk(), store = await memory.open(), card = leadCard("sam")
  await store.update(q => {
    q.cards.push(card)
    lockRows(q, key, enrollment(key, card), sender.member_urn)
  })
  const newer = memory.saved()
  lockReply(newer, "external", normal)
  const raw = JSON.stringify({ version: 1, sessions: { [workspace]: newer } })
  memory.files.set(queuePath, raw)
  await assert.rejects(store.update(q => settleRows(q, key, [
    { row_id: card.row_id, state: "enrolled", detail: "Late result" },
  ])), /changed/)
  assert.equal(store.available, false)
  assert.equal(memory.files.get(queuePath), raw)
  const restart = await memory.open()
  assert.equal(restart.value.cards[0].state, "checking")
  assert.equal(pendingReply(restart.value, sender.connection_id, urn)?.key, "external")
})
