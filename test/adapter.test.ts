import assert from "node:assert/strict"
import { test } from "node:test"
import {
  applySequence, citedSignal, confirmedCount, dedupe, draftMessage, rank, reconcileEnrollment,
  reconcileSequence, reviewEnrollment, reviewSequence, submitEnrollment, validateLead, writingMinimum,
} from "../gui/adapter.ts"
import type { EnrollmentRow, RowResult, Sequence, Step } from "../gui/adapter.ts"
import type { Contract } from "../gui/core/types.ts"
import { chatTools, Evidence } from "../gui/core/evidence.ts"

type Data = Record<string, unknown>
type Call = { name: string; args: Data; key?: string }
const connection_id = "selected"
const sender_urn = "urn:li:fsd_profile:sender"
const campaignId = "9ac45dda-2cb1-4a56-a555-83565f07ebce"
const batchId = "a58941ff-4f4e-4e8d-a220-721a584892dc"

function lead(id: string): EnrollmentRow {
  return {
    row_id: id, profile_url: `https://www.linkedin.com/in/${id}/`, name: "Sam Lee", headline: "Designer", company: "Oak",
    signal_type: "hiring", signal_summary: "Oak is hiring a designer.", source_url: "https://oak.example/jobs/1",
    observed_at: "2026-01-05T13:24:00Z", invitation_note: "  Sam, I saw Oak’s design role.\n", first_message: "",
  }
}

function leads(count: number) {
  return Array.from({ length: count }, (_, i) => lead(`person-${i + 1}`))
}

test("the chat catalog permits only reviewed lookups and setup; approval, application and generic draft reads stay private", () => {
  assert.equal([...chatTools].filter(name => name.startsWith("smore_lookup_")).length, 42)
  for (const tool of ["smore_lookup_people_search", "smore_lookup_linkedin_company_posts", "smore_lookup_linkedin_company_posts_aa8e30936c1f",
    "smore_lookup_jobs_search", "smore_draft_linkedin_message", "smore_set_linkedin_automation_defaults"]) assert.ok(chatTools.has(tool))
  for (const tool of ["smore_submit_linkedin_message", "smore_create_linkedin_campaign", "smore_apply_linkedin_automation",
    "smore_submit_linkedin_outreach", "smore_append_linkedin_campaign", "smore_get_draft", "smore_lookup_people_search_other"]) {
    assert.equal(chatTools.has(tool), false)
  }
})

test("each cited excerpt must occur in the same observed record as the source and the prospect", () => {
  const evidence = Evidence()
  const sam = lead("sam")
  const other = lead("other")
  const { observed_at, signal_type } = evidence.observe("smore_lookup_linkedin_post_comments", { items: [
    { author: { url: sam.profile_url }, comment: "Yesterday: Oak is hiring a designer.", link: sam.source_url },
    { author: { url: other.profile_url }, comment: "Closing applications tomorrow.", link: "https://oak.example/2" },
  ] })
  const card = { ...sam, observed_at, signal_type }
  assert.equal(signal_type, "linkedin_post_comments")
  assert.ok(evidence.supports(card))
  for (const changed of [{ signal_type: "icp_match" }, { observed_at: "2021-01-05T13:24:00Z" }, { profile_url: other.profile_url },
    { source_url: "https://oak.example/2" }, { signal_summary: "Closing applications tomorrow." }, { signal_summary: "oak Is HIRING" },
    { source_url: `${sam.source_url}?ref=another` }, { signal_summary: "Manufactured" }]) {
    assert.equal(evidence.supports({ ...card, ...changed }), false)
  }
  assert.throws(() => evidence.observe("smore_list_linkedin_people", { items: [sam] }))
  assert.equal(Evidence().supports(card), false)
})

test("company evidence uses an exact employer match from a people lookup and firmographics always stay icp_match", () => {
  const evidence = Evidence()
  const sam = lead("sam")
  const profile = evidence.observe("smore_lookup_people_search", { people: [{ url: sam.profile_url, title: "Designer", company: { name: "Oak" } }] })
  assert.equal(profile.signal_type, "icp_match")
  assert.ok(evidence.supports({ ...sam, ...profile, signal_summary: "Designer", source_url: sam.profile_url }))
  const hiring = evidence.observe("smore_lookup_jobs_search", [{ job: sam.signal_summary, employer: "Oak", link: sam.source_url }])
  assert.ok(evidence.supports({ ...sam, ...hiring }))
  assert.equal(evidence.supports({ ...sam, ...hiring, company: "Another" }), false)
  const unrelated = evidence.observe("smore_lookup_jobs_search", [{ title: "Oak", employer: "Another", job: sam.signal_summary,
    link: sam.source_url }], "2026-01-05T13:24:02Z")
  assert.equal(evidence.supports({ ...sam, ...unrelated }), false)
})

test("mixed profiles and indirect employer mentions cannot join a prospect to someone else’s signal", () => {
  const sam = lead("sam")
  const other = lead("casey")
  const evidence = Evidence()
  const mention = evidence.observe("smore_lookup_linkedin_post_comments", {
    author: { url: other.profile_url }, mentioned: { url: sam.profile_url }, comment: sam.signal_summary, link: sam.source_url,
  })
  assert.equal(evidence.supports({ ...sam, ...mention }), false)
  const hiring = evidence.observe("smore_lookup_jobs_search", { employer: "Oak", job: sam.signal_summary, link: sam.source_url })
  const person = { url: sam.profile_url, first_name: "Sam", company: "Oak" }
  evidence.observe("smore_lookup_companies_search", { items: [person] })
  evidence.observe("smore_lookup_people_search", { items: [
    { ...person, manager: { url: other.profile_url } },
    { url: sam.profile_url, previous: { company: "Oak" } },
    { ...person, employer: "Elm" },
  ] })
  assert.equal(evidence.firstName(sam), undefined)
  assert.equal(evidence.supports({ ...sam, ...hiring }), false)
  evidence.observe("smore_lookup_people_resolve", { ...person, firstName: "Casey" })
  assert.equal(evidence.firstName(sam), undefined)
  assert.equal(evidence.supports({ ...sam, ...hiring }), true)
  evidence.observe("smore_lookup_linkedin_profile_live_fetch", { ...person, company: "Elm" })
  assert.equal(evidence.supports({ ...sam, ...hiring }), false)
  assert.equal(evidence.firstName({ ...sam, company: "Elm" }), undefined)
})

test("contact values require a single sourced first name, profile and employer without splitting a display name", () => {
  const evidence = Evidence()
  const sam = lead("sam")
  const person = { url: sam.profile_url, name: "Sam Lee", company: { name: "Oak" } }
  const observe = (...records: object[]) => evidence.observe("smore_lookup_people_search", { people: records })
  observe(person, { ...person, url: lead("other").profile_url, first_name: "Another" })
  assert.equal(evidence.firstName(sam), undefined)
  for (const invalid of ["", "New\nName", "a".repeat(201)]) {
    observe({ ...person, first_name: invalid })
    assert.equal(citedSignal({ ...sam, first_name: invalid }), false)
  }
  observe({ ...person, first_name: "Alex", colleague: { url: lead("other").profile_url } })
  assert.equal(evidence.firstName(sam), undefined)
  observe({ ...person, first_name: "Sam" }, { ...person, firstName: "Sam" })
  assert.equal(evidence.firstName(sam), "Sam")
  assert.equal(evidence.firstName({ ...sam, company: "Elm" }), undefined)
  observe({ ...person, first_name: "Samantha" })
  assert.equal(evidence.firstName(sam), undefined)
})

function sequence(): Sequence {
  return {
    defaults_revision: 6, person_id: "c275a6b0-b065-4e9a-bebb-9fa31f572d57",
    steps: ["after_accept", "follow_up", "request_email", "thank_you"],
    after_accept_delay_seconds: 0, follow_up_delay_seconds: 3600,
    templates: { after_accept: "Hello {first_name}!", follow_up: "Is {company} still hiring?",
      request_email: "Where should I send the details?", thank_you: "Thank you, {first_name}." },
  }
}

function fixture() {
  const calls: Call[] = [], writes: Call[] = [], order: string[] = []
  const saved = new Map<string, Data>(), settled = new Map<string, RowResult[]>()
  const sender = { connection_id, member_urn: sender_urn, display_name: "Pat", status: "connected", can_send: true,
    confirmed_linkedin_sends_count: 7 }
  const policy = { connection_id, sender_urn, revision: 3, enabled: true, invitation_note_limit: 200,
    time_zone: "America/New_York", windows: [{ day: 1, start: "09:00", end: "16:00" }], daily_limit: 80, weekly_invitation_limit: 40 }
  const campaign = { id: campaignId, name: "Pat’s campaign", revision: 8, connection_id, sender_urn,
    status: "active", follow_up_delay_seconds: 120 }
  const defaults = { revision: 6, after_accept_delay_seconds: 0, follow_up_delay_seconds: 3600, steps: sequence().steps,
    templates: { after_accept: 2, follow_up: 7, request_email: 1, thank_you: 4 }, current_template_revisions: { after_accept: 9 } }
  const account = { account_id: connection_id, sender_urn, status: "active", defaults_revision: 6, inherits: true, exceptions: null }
  const append = (args: Data) => ({
    campaign_id: campaignId, batch_id: batchId, batch_enrollment_id: "enrollment", revision: ++campaign.revision,
    added_row_ids: (args.rows as Data[]).map(row => row.row_id), already_present_row_ids: [], conflicting_row_ids: [], blocked_row_ids: [],
  })
  const tools: Record<string, (args: Data) => unknown> = {
    smore_list_linkedin_connections: () => ({ connections: [{ ...sender, connection_id: "another", confirmed_linkedin_sends_count: 987 }, sender] }),
    smore_get_linkedin_activity_policy: () => policy,
    smore_list_linkedin_account_campaigns: () => ({ items: [campaign] }),
    smore_list_linkedin_people: () => ({ items: [] }),
    smore_append_linkedin_campaign: append,
    smore_get_linkedin_automation_defaults: () => defaults,
    smore_list_linkedin_templates: ({ name, revision }) => ({ items: [{ name, revision, text: sequence().templates[name as Step] }] }),
    smore_preview_linkedin_template: ({ name, person_id, text }) => ({ name, person_id, revision: 0,
      text: String(text).replace("{first_name}", "Sam").replace("{company}", "Oak"), missing: [], over_limit: false }),
    smore_apply_linkedin_automation: () => ({ defaults_revision: 6, results: [{ account_id: connection_id, sender_urn, result: "activated", revision: 1 }] }),
    smore_get_linkedin_account_automation: () => account,
    smore_draft_linkedin_message: ({ type }) => ({ draft_id: "draft", platform: "linkedin", type, state: "queued", poll_after_s: 2 }),
  }
  const api: Contract = {
    async tools() { return [] },
    async call<T>(name: string, args: Data, key?: string) {
      const call = { name, args, key }
      calls.push(call)
      if (!/^smore_(?:list|get|preview)_/.test(name)) {
        order.push("dispatch")
        writes.push(call)
      }
      if (!tools[name]) throw new Error(`Unexpected tool: ${name}`)
      return tools[name](args) as T
    },
  }
  async function persist(key: string, args: Data) {
    await Promise.resolve()
    assert.equal(saved.has(key), false)
    saved.set(key, JSON.parse(JSON.stringify(args)))
    order.push("persist")
  }
  async function settle(key: string, rows: RowResult[]) {
    await Promise.resolve()
    assert.ok(saved.has(key))
    settled.set(key, rows)
    order.push("settle")
  }
  return { api, tools, calls, writes, order, sender, policy, campaign, defaults, account, append, saved, settled, persist, settle }
}

test("workspace campaign identity is bound at review, dispatch and receipt", async () => {
  const workspaceCampaign = { id: "team-a", name: "Design teams" }
  for (const mode of ["unchanged", "renamed", "missing receipt"]) {
    const f = fixture()
    const live = { ...workspaceCampaign, status: "active" }
    f.tools.smore_list_workspace_campaigns = () => ({ items: [live] })
    f.tools.smore_append_linkedin_campaign = args => ({ ...f.append(args), workspace_campaign: mode === "missing receipt" ? null : live })
    const review = await reviewEnrollment(f.api, connection_id, leads(1), { workspaceCampaign })
    const send = () => submitEnrollment(f.api, review, "review", f.persist, f.settle)
    if (mode === "renamed") {
      live.name = "Different name"
      await assert.rejects(send, /workspace campaign changed/)
      assert.equal(f.writes.length, 0)
    } else {
      assert.equal((await send())[0].state, mode === "unchanged" ? "enrolled" : "checking")
      assert.equal(f.writes[0].args.workspace_campaign_id, workspaceCampaign.id)
      assert.equal(f.saved.get("review:1")?.workspace_campaign_id, workspaceCampaign.id)
    }
  }
})

test("writing requires 100 of each delivery for the selected account even when learning is off", async () => {
  const f = fixture()
  const items = Array.from({ length: 100 }, (_, i) => ({ member_urn: `user-${i}`, invitation_note: "Note",
    invitation_sent_at: "2025-02-01T10:30:00Z", first_message: "Message", message_sent_at: "2025-02-02T10:30:00Z" }))
  f.tools.smore_list_linkedin_campaign_recipients = args => {
    assert.equal(args.account_campaign_id, campaignId)
    return { items }
  }
  assert.ok(await writingMinimum(f.api, f.sender))
  items[99].message_sent_at = ""
  assert.equal(await writingMinimum(f.api, f.sender), false)
  items[99] = items[0]
  assert.equal(await writingMinimum(f.api, f.sender), false)
})

test("a cited lead has a real profile shape, a dated source and editable exact hooks", () => {
  const row = lead("sam")
  assert.ok(citedSignal(row))
  assert.ok(citedSignal({ ...row, source_url: "http://oak.example/jobs/1" }))
  assert.ok(citedSignal({ ...row, signal_type: "icp_match", invitation_note: "" }))
  for (const invalid of [null, {}, ...["signal_type", "signal_summary", "source_url", "observed_at", "name"].map(field =>
    ({ ...row, [field]: " " })), { ...row, first_message: null }, { ...row, source_url: "javascript:alert(1)" },
    { ...row, source_url: "https://user@oak.example/" }, { ...row, observed_at: "2026-02-31T12:00:00Z" },
    { ...row, observed_at: "0001-01-01T00:00:00Z" },
    { ...row, observed_at: "yesterday" }, { ...row, profile_url: "https://linkedin.com.example/in/sam/" },
    { ...row, profile_url: "https://linkedin.com/in/a%2Fb/" }, { ...row, profile_url: "https://linkedin.com/company/oak" }]) {
    assert.equal(citedSignal(invalid), false)
  }
  assert.equal(validateLead(row), undefined)
  for (const invitation_note of ["", "    ", "{first_name}, hi", "a".repeat(301), "a".repeat(299) + "🙂"]) {
    assert.ok(validateLead({ ...row, invitation_note }))
  }
  for (const first_message of [" ", "Hi {company}", "a".repeat(1001)]) assert.ok(validateLead({ ...row, first_message }))
  assert.equal(validateLead({ ...row, invitation_note: "🙂".repeat(150), first_message: "🙂".repeat(500) }), undefined)
  assert.ok(validateLead({ ...row, invitation_note: "a".repeat(201) }, 200))
  assert.equal(validateLead({ ...row, first_message: "See https://oak.example/" }), undefined)
})

test("ranking keeps the strongest citation and People dedupe follows every opaque cursor workspace-wide", async () => {
  const f = fixture()
  const weak = { ...lead("weak"), profile_url: "https://linkedin.com/in/SAM?trk=1", signal_type: "icp_match" }
  const sam = { ...lead("sam"), observed_at: "2025-01-02T18:35:10+02:00" }
  const known = lead("zoe\u0308")
  const input = [weak, sam, known, lead("new")]
  assert.deepEqual(rank(input).map(row => row.row_id), [known.row_id, "new", "sam", "weak"])
  assert.equal(input[0], weak)
  let page = 0
  f.tools.smore_list_linkedin_people = args => {
    assert.deepEqual(args, page ? { cursor: `next:${page}`, limit: 100 } : { limit: 100 })
    if (++page === 112) return { items: [{ linkedin_url: "https://linkedin.com/in/Zo%C3%AB/", state: "invite_queued" }] }
    return { items: [], next_cursor: `next:${page}` }
  }
  const result = await dedupe(f.api, input)
  assert.equal(page, 112)
  assert.deepEqual(result.rows, [input[3], sam])
  assert.deepEqual(result.skipped, [known, weak])
  f.tools.smore_list_linkedin_people = () => ({ items: [], next_cursor: "loop" })
  await assert.rejects(dedupe(f.api, input), /cursor/)
  f.tools.smore_list_linkedin_people = () => ({ people: [] })
  await assert.rejects(dedupe(f.api, input))
})

test("People keeps untouched contacts eligible while excluding active, contacted, stopped and uncertain rows on any page", async () => {
  const f = fixture()
  const rows = leads(10)
  const states = ["not_contacted", "invite_failed", "invite_sent", "stopped", "invite_unknown", "message_unknown",
    "accepted", "not_contacted", "invite_failed", "not_contacted"]
  const people = states.map((state, index) => ({ state, linkedin_url: rows[index].profile_url }))
  f.tools.smore_list_linkedin_people = ({ cursor }) => !cursor ? { items: people, next_cursor: "more" } : { items: [
    { ...people[7], invited_at: "2026-04-04T20:01:00Z" }, { ...people[8], workflow_state: "queued" },
    { linkedin_url: "", row_id: rows[9].row_id, state: "messaged" },
  ] }
  const { rows: eligible, skipped } = await dedupe(f.api, rows)
  assert.deepEqual(eligible, rows.slice(0, 2))
  assert.deepEqual(skipped, rows.slice(2))
})

test("a failed invitation is eligible only when no other contact, hold or pending action remains", async () => {
  const f = fixture()
  const signals = ["first_replied_at", "email_shared_at", "emailed_at", "follow_up_due_at", "stop_reason", "automation_hold"]
  const rows = leads(signals.length + 1)
  f.tools.smore_list_linkedin_people = () => ({ items: rows.map(({ profile_url: linkedin_url }, i) => ({
    linkedin_url, state: "invite_failed", workflow_state: "awaiting_invitation",
    ...(signals[i] && { [signals[i]]: "present" }),
  })) })
  const result = await dedupe(f.api, rows)
  assert.deepEqual(result.rows, rows.slice(-1))
  assert.deepEqual(result.skipped, rows.slice(0, -1))
})

test("review snapshots the sender, policy and exact text; append persists and settles 100-row chunks in order", async () => {
  const f = fixture(), input = leads(205)
  input[1].first_message = "Thanks, Sam.\n"
  f.tools.smore_list_linkedin_people = () => ({ items: [{ linkedin_url: input[204].profile_url }] })
  const review = await reviewEnrollment(f.api, connection_id, input, { learning: true })
  assert.equal(review.rows.length, 204)
  assert.deepEqual(review.skipped, [input[204]])
  assert.deepEqual(review.sender, { connection_id, member_urn: sender_urn, display_name: "Pat" })
  assert.deepEqual(review.policy, f.policy)
  assert.equal(review.campaign.revision, 8)
  assert.equal(f.writes.length, 0)
  assert.equal(f.saved.size, 0)
  input[0].invitation_note = "Edited elsewhere"
  const result = await submitEnrollment(f.api, review, "enroll", f.persist, f.settle)
  assert.equal(result.length, 204)
  assert.ok(result.every(row => row.state === "enrolled"))
  assert.deepEqual(f.order, Array(3).fill(["persist", "dispatch", "settle"]).flat())
  assert.deepEqual(f.writes.map(call => (call.args.rows as Data[]).length), [100, 100, 4])
  for (const [i, call] of f.writes.entries()) {
    const key = `enroll:${i + 1}`
    assert.equal(call.name, "smore_append_linkedin_campaign")
    assert.equal(call.key, key)
    assert.deepEqual(f.saved.get(key), call.args)
    assert.deepEqual(call.args, { connection_id, policy_revision: 3, track_until: review.track_until, idempotency_key: key,
      account_campaign_id: campaignId, expected_revision: 8 + i,
      rows: review.rows.slice(i * 100, i * 100 + 100).map(row => ({
        row_id: row.row_id, profile_url: row.profile_url, invitation_note: row.invitation_note, first_message: row.first_message,
        voice_confirmation: true, signal_context: { signal_type: row.signal_type, signal_summary: row.signal_summary,
          source_url: row.source_url, observed_at: row.observed_at },
      })) })
  }
  assert.equal(review.rows[0].invitation_note, lead("person-1").invitation_note)
  assert.equal(f.settled.size, 3)
  await assert.rejects(submitEnrollment(f.api, review, "again", f.persist, f.settle), /Review/)
  assert.equal(f.writes.length, 3)
})

test("large multibyte messages respect the server request size without dropping any leads", async () => {
  const f = fixture()
  const input = leads(100).map(row => ({ ...row, first_message: "界".repeat(1000) }))
  const review = await reviewEnrollment(f.api, connection_id, input)
  const results = await submitEnrollment(f.api, review, "large", f.persist, f.settle)
  assert.equal(results.length, 100)
  assert.equal(f.writes.length, 2)
  for (const call of f.writes) assert.ok(Buffer.byteLength(JSON.stringify(call.args)) <= 256 * 1024)
})

test("only reviewed new-contact values accompany an invitation and changes require a fresh review", async () => {
  const f = fixture()
  const sam = { ...lead("sam"), first_name: "Sam" }
  const review = await reviewEnrollment(f.api, connection_id, [sam, lead("alex")])
  await submitEnrollment(f.api, review, "contacts", f.persist, f.settle)
  const [first, second] = f.writes[0].args.rows as Data[]
  assert.equal(first.first_name, "Sam")
  assert.equal(first.company, sam.company)
  assert.equal(second.first_name, undefined)
  assert.equal(second.company, undefined)
  for (const key of ["first_name", "company"] as const) {
    const changed = await reviewEnrollment(f.api, connection_id, [sam])
    changed.rows[0][key] = "Changed"
    await assert.rejects(submitEnrollment(f.api, changed, "changed", f.persist, f.settle), /Review/)
  }
  assert.equal(f.writes.length, 1)
})

test("only specifically opted-in new rows carry their reviewed signal and confirmation", async () => {
  const f = fixture()
  const input = leads(3).map(row => ({ ...row, voice_confirmation: true, signal_context: { ignored: "untrusted" } }))
  const review = await reviewEnrollment(f.api, connection_id, input, { learning: true, learningRowIds: ["person-2"] })
  assert.deepEqual(review.learningRowIds, ["person-2"])
  await submitEnrollment(f.api, review, "selected", f.persist, f.settle)
  const rows = f.writes[0].args.rows as Data[]
  assert.deepEqual(rows.map(row => row.voice_confirmation), [undefined, true, undefined])
  const { signal_type, signal_summary, source_url, observed_at } = input[1]
  assert.deepEqual(rows.map(row => row.signal_context), [undefined, { signal_type, signal_summary, source_url, observed_at }, undefined])
})

test("policy, campaign, identity, selection and edits are rechecked before persisting any approval", async () => {
  for (const change of ["policy", "disabled", "campaign", "sender", "recipient", "edited"]) {
    const f = fixture()
    const review = await reviewEnrollment(f.api, connection_id, [lead("sam")])
    if (change === "policy") f.policy.revision++
    if (change === "disabled") f.policy.enabled = false
    if (change === "campaign") f.campaign.revision++
    if (change === "sender") f.sender.member_urn = "different"
    if (change === "recipient") f.tools.smore_list_linkedin_people = () => ({ items: [{ linkedin_url: lead("sam").profile_url }] })
    if (change === "edited") review.rows[0].first_message = "Unreviewed"
    await assert.rejects(submitEnrollment(f.api, review, "enroll", f.persist, f.settle))
    assert.deepEqual(f.order, [])
  }
  const f = fixture()
  await assert.rejects(reviewEnrollment(f.api, connection_id, [{ ...lead("sam"), invitation_note: "" }]), /factual/)
  await assert.rejects(reviewEnrollment(f.api, connection_id, [{ ...lead("sam"), invitation_note: "a".repeat(201) }]), /200/)
  await assert.rejects(reviewEnrollment(f.api, connection_id, [lead("sam"), lead("sam")]), /unique/)
  f.policy.sender_urn = "wrong"
  await assert.rejects(reviewEnrollment(f.api, connection_id, [lead("sam")]), /policy/)
  f.policy.sender_urn = sender_urn
  f.campaign.connection_id = "wrong"
  await assert.rejects(reviewEnrollment(f.api, connection_id, [lead("sam")]), /campaign/)
  assert.deepEqual(f.order, [])
})

test("unpersisted chunks never dispatch and failed settlement stops later chunks", async () => {
  for (const failure of ["persist", "settle"]) {
    const f = fixture()
    const review = await reviewEnrollment(f.api, connection_id, leads(101))
    const fail = async () => { throw new Error("storage failed") }
    await assert.rejects(submitEnrollment(f.api, review, "enroll",
      failure === "persist" ? fail : f.persist, failure === "settle" ? fail : f.settle), /storage failed/)
    assert.deepEqual(f.order, failure === "persist" ? [] : ["persist", "dispatch"])
  }
})

test("a policy change between chunks preserves the first settlement and leaves remaining rows untouched", async () => {
  const f = fixture()
  const review = await reviewEnrollment(f.api, connection_id, leads(101))
  await assert.rejects(submitEnrollment(f.api, review, "stale", f.persist, async (key, rows) => {
    await f.settle(key, rows)
    f.policy.revision++
  }), /policy/)
  assert.deepEqual(f.order, ["persist", "dispatch", "settle"])
  assert.equal(f.settled.get("stale:1")?.length, 100)
  assert.equal(f.saved.has("stale:2"), false)
})

test("each additional chunk checks for intervening workspace outreach before saving a send", async () => {
  const f = fixture()
  const rows = leads(101)
  const review = await reviewEnrollment(f.api, connection_id, rows)
  await assert.rejects(submitEnrollment(f.api, review, "changed", f.persist, async (key, results) => {
    await f.settle(key, results)
    f.tools.smore_list_linkedin_people = ({ cursor }) => !cursor ? { items: [], next_cursor: "more" } : {
      items: [{ linkedin_url: rows[100].profile_url, state: "invite_queued", connection_id: "another" }],
    }
  }), /recipient/)
  assert.deepEqual(f.order, ["persist", "dispatch", "settle"])
  assert.equal(f.saved.has("changed:2"), false)
  assert.equal(f.settled.get("changed:1")?.length, 100)
})

test("learning follows the verified sender before every chunk and cannot turn on mid-approval", async () => {
  for (const count of [undefined, -1, "7", 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const f = fixture()
    f.sender.confirmed_linkedin_sends_count = 0
    const review = await reviewEnrollment(f.api, connection_id, leads(201), { learning: true })
    assert.equal(review.learning, true)
    await submitEnrollment(f.api, review, "change", f.persist, async (key, rows) => {
      await f.settle(key, rows)
      const current = key === "change:1" ? count : 1
      f.tools.smore_list_linkedin_connections = () => ({ connections: [{ ...f.sender, confirmed_linkedin_sends_count: current }] })
    })
    assert.equal(f.writes.length, 3)
    for (const [i, write] of f.writes.entries()) {
      assert.deepEqual(write.args, f.saved.get(`change:${i + 1}`))
      for (const row of write.args.rows as Data[]) {
        assert.equal(Object.hasOwn(row, "voice_confirmation"), i === 0)
        assert.equal(Object.hasOwn(row, "signal_context"), i === 0)
      }
    }
    f.tools.smore_list_linkedin_connections = () => ({ connections: [{ ...f.sender, confirmed_linkedin_sends_count: count }] })
    const inactive = await reviewEnrollment(f.api, connection_id, [lead("different")], { learning: true })
    assert.equal(inactive.learning, false)
    f.tools.smore_list_linkedin_connections = () => ({ connections: [f.sender] })
    await submitEnrollment(f.api, inactive, "returned", f.persist, f.settle)
    assert.doesNotMatch(JSON.stringify(f.writes.at(-1)), /voice_confirmation|signal_context/)
  }
})

test("an existing approved batch verifies the original people and uses only create’s supported fields", async () => {
  const f = fixture(), input = leads(2)
  input[0].first_message = "Welcome."
  const existingBatch = { id: batchId, name: "Approved invitations" }
  f.tools.smore_get_linkedin_outreach = args => {
    const row = input[args.cursor ? 1 : 0]
    return { batch_id: batchId, sender: f.sender, next_cursor: args.cursor ? "" : "b",
      rows: [{ action: "connect", row_id: row.row_id, message: row.invitation_note, profile_url: row.profile_url }] }
  }
  f.tools.smore_create_linkedin_campaign = () => ({
    id: "created", account_campaign_id: campaignId, existing_batch_id: batchId, connection_id, sender_urn,
    recipients: [{ row_id: input[0].row_id, first_message: "Welcome." }], skipped_row_ids: [input[1].row_id],
  })
  const review = await reviewEnrollment(f.api, connection_id, input, { existingBatch, learning: true })
  assert.equal(review.learning, false)
  const result = await submitEnrollment(f.api, review, "adopt", f.persist, f.settle)
  assert.deepEqual(result.map(row => row.state), ["enrolled", "skipped"])
  assert.deepEqual(f.writes, [{ name: "smore_create_linkedin_campaign", key: "adopt:1",
    args: { existing_batch_id: batchId, name: existingBatch.name, connection_id, policy_revision: 3,
      skip_active: true, idempotency_key: "adopt:1", track_until: review.track_until,
      rows: input.map(({ row_id, first_message }) => ({ row_id, first_message })) } }])
  const changed = [{ ...input[0], profile_url: lead("different").profile_url }]
  await assert.rejects(reviewEnrollment(f.api, connection_id, changed, { existingBatch }), /original/)
})

test("append trusts only explicit, unambiguous row outcomes and omits learning fields by default", async () => {
  const f = fixture()
  f.tools.smore_append_linkedin_campaign = args => ({ ...f.append(args), added_row_ids: ["person-1", "person-5"],
    already_present_row_ids: ["person-2", "person-5"], conflicting_row_ids: ["person-3"], blocked_row_ids: ["person-4"] })
  const review = await reviewEnrollment(f.api, connection_id, leads(101))
  const results = await submitEnrollment(f.api, review, "mixed", f.persist, f.settle)
  assert.deepEqual(results.slice(0, 6).map(row => row.state), ["enrolled", "skipped", "blocked", "blocked", "checking", "checking"])
  assert.equal(results.length, 100)
  assert.deepEqual(f.order, ["persist", "dispatch", "settle"])
  const { row_id, profile_url, invitation_note, first_message } = review.rows[0]
  assert.deepEqual((f.writes[0].args.rows as Data[])[0], { row_id, profile_url, invitation_note, first_message })
})

test("a timeout locks just the attempted rows and read-only reconciliation verifies the original profile and copy", async () => {
  const f = fixture(), input = leads(201)
  f.tools.smore_append_linkedin_campaign = args => {
    if (args.idempotency_key === "batch:2") throw new Error("timeout")
    return f.append(args)
  }
  const review = await reviewEnrollment(f.api, connection_id, input)
  const results = await submitEnrollment(f.api, review, "batch", f.persist, f.settle)
  assert.equal(results.length, 200)
  assert.ok(results.slice(0, 100).every(row => row.state === "enrolled"))
  assert.ok(results.slice(100).every(row => row.state === "checking"))
  assert.deepEqual([...f.settled.keys()], ["batch:1", "batch:2"])
  const request = f.saved.get("batch:2")
  assert.ok(request)
  const recipient = (i: number) => ({ row_id: input[i].row_id, first_message: "", batch_id: batchId, batch_enrollment_id: "receipt",
    person: { linkedin_url: input[i].profile_url }, invitation_note: input[i].invitation_note, state: "invite_queued" })
  f.tools.smore_list_linkedin_campaign_recipients = args => args.cursor ? { items: [recipient(100)] } : {
    items: [{ ...recipient(101), first_message: "Different" }, { ...recipient(102), state: "invite_unknown" },
      { ...recipient(103), person: recipient(100).person }, { ...recipient(104), invitation_note: "Different" }],
    next_cursor: "more",
  }
  const verified = await reconcileEnrollment(f.api, request, review.sender.member_urn)
  assert.equal(verified[0].state, "enrolled")
  assert.ok(verified.slice(1).every(row => row.state === "checking"))
  assert.equal(f.writes.length, 2)
})

test("an explicit policy refusal stops enrollment and preserves the explanation", async () => {
  const reasons = { weekly_invitation_limit: "weekly", monthly_invitation_limit: "monthly", daily_limit: "request allowance",
    daily_invitation_number: "invitation allowance", sender_paused: "paused", outside_window: "working hours",
    ended_approval: "ended", insufficient_scope: "Sign in", activity_disabled: "monitoring", outreach_disabled: "disabled" }
  for (const [code, detail] of Object.entries(reasons)) {
    const f = fixture()
    f.tools.smore_append_linkedin_campaign = () => { throw { code } }
    const review = await reviewEnrollment(f.api, connection_id, leads(101))
    const results = await submitEnrollment(f.api, review, "refused", f.persist, f.settle)
    assert.equal(results.length, 100)
    assert.ok(results.every(row => row.state === "blocked" && row.detail.includes(detail)))
    assert.equal(f.writes.length, 1)
  }
})

test("sequence review reads bound revisions and previews exact copies before one approved, locally keyed apply", async () => {
  const f = fixture(), staged = sequence()
  const review = await reviewSequence(f.api, connection_id, staged)
  assert.deepEqual(review.templates, staged.templates)
  assert.deepEqual(review.previews, { after_accept: "Hello Sam!", follow_up: "Is Oak still hiring?",
    request_email: "Where should I send the details?", thank_you: "Thank you, Sam." })
  assert.deepEqual(f.calls.filter(call => call.name === "smore_list_linkedin_templates").map(call => call.args),
    staged.steps.map(name => ({ name, revision: f.defaults.templates[name] })))
  assert.deepEqual(f.calls.filter(call => call.name === "smore_preview_linkedin_template").map(call => call.args),
    staged.steps.map(name => ({ name, person_id: staged.person_id, text: staged.templates[name] })))
  assert.deepEqual(f.order, [])
  const result = await applySequence(f.api, review, "apply-once", f.persist)
  assert.equal(result.state, "applied")
  assert.equal(f.calls.filter(call => call.name === "smore_get_linkedin_automation_defaults").length, 2)
  const args = { defaults_revision: 6, account_ids: [connection_id] }
  assert.deepEqual(f.saved.get("apply-once"), args)
  assert.deepEqual(f.order, ["persist", "dispatch"])
  assert.deepEqual(f.writes, [{ name: "smore_apply_linkedin_automation", args, key: undefined }])
  await assert.rejects(applySequence(f.api, review, "apply-again", f.persist), /Review/)
  assert.equal(f.writes.length, 1)
})

test("mismatched defaults, unsaved text, unsupported fields and unusable previews cannot be approved", async () => {
  const f = fixture(), staged = sequence()
  for (const change of [{ defaults_revision: 4 }, { follow_up_delay_seconds: 3601 }, { after_accept_delay_seconds: 60 },
    { templates: { ...staged.templates, follow_up: "Not saved" } }, { templates: { ...staged.templates, after_accept: "{last_name}" } },
    { templates: { ...staged.templates, thank_you: "{{company}}" } }, { templates: { ...staged.templates, email: "Hidden" } }]) {
    await assert.rejects(reviewSequence(f.api, connection_id, { ...staged, ...change }))
  }
  await assert.rejects(reviewSequence(f.api, connection_id, { ...staged, steps: [...staged.steps, "thank_you"] }))
  await assert.rejects(reviewSequence(f.api, connection_id, { ...staged, steps: ["after_accept"], templates: { after_accept: "Hello" } }))
  for (const change of [{ missing: ["first_name"] }, { over_limit: true }, { person_id: "another" }]) {
    f.tools.smore_preview_linkedin_template = args => ({ ...args, missing: [], over_limit: false, ...change })
    await assert.rejects(reviewSequence(f.api, connection_id, staged), /preview/)
  }
  assert.deepEqual(f.order, [])
})

test("sequence approval rechecks identity, bindings and revision, and awaits storage before dispatch", async () => {
  for (const change of ["edited", "revision", "binding", "sender", "storage"]) {
    const f = fixture()
    const review = await reviewSequence(f.api, connection_id, sequence())
    if (change === "edited") review.templates.thank_you = "Changed"
    if (change === "revision") f.defaults.revision++
    if (change === "binding") f.defaults.templates.after_accept++
    if (change === "sender") f.sender.member_urn = "different"
    const persist = change === "storage" ? async () => { throw new Error("storage failed") } : f.persist
    await assert.rejects(applySequence(f.api, review, "apply", persist))
    assert.deepEqual(f.order, [])
  }
})

test("sequence uncertainty reconciles only the selected account’s active inherited revision without replay", async () => {
  const f = fixture()
  f.tools.smore_apply_linkedin_automation = () => { throw new Error("timeout") }
  const review = await reviewSequence(f.api, connection_id, sequence())
  const result = await applySequence(f.api, review, "apply", f.persist)
  assert.equal(result.state, "checking")
  const request = f.saved.get("apply")
  assert.ok(request)
  for (const mismatch of [{ defaults_revision: 5 }, { sender_urn: "other" }, { account_id: "other" }, { inherits: false }]) {
    f.tools.smore_get_linkedin_account_automation = () => ({ ...f.account, ...mismatch })
    assert.equal((await reconcileSequence(f.api, request, review.sender)).state, "checking")
  }
  f.tools.smore_get_linkedin_account_automation = () => f.account
  f.sender.member_urn = f.account.sender_urn = "replacement"
  assert.equal((await reconcileSequence(f.api, request, review.sender)).state, "checking")
  f.sender.member_urn = f.account.sender_urn = sender_urn
  assert.equal((await reconcileSequence(f.api, request, review.sender)).state, "applied")
  assert.equal(f.writes.length, 1)
})

test("per-account refusals, pauses and foreign apply responses never appear as an activation", async () => {
  for (const result of ["kept_exceptions", "needs_monitoring_policy", "needs_authority", "paused", "unchanged", "activated"]) {
    const f = fixture()
    f.account.status = "paused"
    const account_id = result === "activated" ? "another" : connection_id
    f.tools.smore_apply_linkedin_automation = () => ({ defaults_revision: 6, results: [{ result, account_id, sender_urn }] })
    const review = await reviewSequence(f.api, connection_id, sequence())
    const answer = await applySequence(f.api, review, "apply", f.persist)
    assert.equal(answer.state, result === "activated" ? "checking" : "blocked")
    assert.equal(answer.restage, undefined)
  }
})

test("a conflict with a mismatched account, sender, revision or result count stays uncertain", async () => {
  const conflict = { account_id: connection_id, sender_urn, result: "conflict" }
  for (const change of [{ defaults_revision: 5 }, { results: [conflict, conflict] },
    { results: [{ ...conflict, account_id: "another" }] }, { results: [{ ...conflict, sender_urn: "another" }] }]) {
    const f = fixture()
    f.tools.smore_apply_linkedin_automation = () => ({ defaults_revision: 6, results: [conflict], ...change })
    const review = await reviewSequence(f.api, connection_id, sequence())
    const answer = await applySequence(f.api, review, "apply", f.persist)
    assert.equal(answer.state, "checking")
    assert.equal(answer.restage, undefined)
    assert.equal(f.writes.length, 1)
  }
})

test("learning counts come only from the selected connection and personalization is opt-in", async () => {
  const f = fixture()
  const connections = f.tools.smore_list_linkedin_connections({})
  assert.equal(confirmedCount(connections, connection_id), 7)
  assert.equal(confirmedCount(connections, "absent"), 0)
  assert.equal(confirmedCount([f.sender, f.sender], connection_id), 0)
  for (const count of [undefined, -1, 0.1, "7", Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(confirmedCount([{ ...f.sender, confirmed_linkedin_sends_count: count, invites_sent_this_week: 800 }], connection_id), 0)
  }
  const input = { type: "invite" as const, first_name: "Sam", source_text: lead("sam").invitation_note, char_limit: 200 }
  const draft = await draftMessage(f.api, input, "standard", f.persist)
  assert.equal(draft.draft_id, "draft")
  await draftMessage(f.api, { ...input, sender_urn }, "personal", f.persist)
  await draftMessage(f.api, { ...input, sender_urn, learning_threshold: 1 }, "learning", f.persist)
  assert.deepEqual(f.writes.map(call => call.args), [
    { ...input, idempotency_key: "standard" },
    { ...input, idempotency_key: "personal", sender_urn, learning_threshold: 100 },
    { ...input, idempotency_key: "learning", sender_urn, learning_threshold: 1 },
  ])
  for (const call of f.writes) {
    assert.equal(call.name, "smore_draft_linkedin_message")
    assert.equal(call.key, call.args.idempotency_key)
    assert.deepEqual(f.saved.get(String(call.key)), call.args)
  }
  await assert.rejects(draftMessage(f.api, { ...input, learning_threshold: 1 }, "no-sender", f.persist))
  await assert.rejects(draftMessage(f.api, { ...input, sender_urn, learning_threshold: 0 }, "negative", f.persist))
  await assert.rejects(draftMessage(f.api, input, "unsaved-key", async () => { throw new Error("storage failed") }))
  assert.deepEqual(f.order, ["persist", "dispatch", "persist", "dispatch", "persist", "dispatch"])
  assert.equal(confirmedCount(connections, connection_id), 7)
})
