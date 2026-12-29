import { applySequence, readSender, reconcileEnrollment, reconcileSequence, reviewEnrollment, reviewSequence, submitEnrollment } from "../adapter"
import { classifyRefusal, conversationName, dispatchReply, listConversations, pollReply, reviewReply, sameMessage } from "../inbox"
import { Refusal } from "./contract"
import type { Contract, Receipt } from "./types"
import { lockActivation, lockReply, lockRows, pendingReply, record, settleRows, type Activation, type Card, type QueueStore, type Reply } from "./queue"
import { noPersonalMessage, policySummary, sequenceSummary, type Panel } from "./panel"

export function Approvals(api: Contract, panel: Panel, store: ReturnType<typeof QueueStore>, random: () => string,
    current: () => boolean, decide: (title: string, exact: string, accept: string, notice: string) => Promise<boolean>,
    availability: () => number, verifyLearning: () => Promise<void>) {
  const updated = () => new Error("The sender or approval changed. Review it again.")
  function learningReview() {
    const version = availability()
    const enabled = panel.settings.learningEnabled && panel.sender?.confirmed_linkedin_sends_count !== undefined
    const eligible = () => enabled && version === availability() && panel.settings.learningEnabled &&
      panel.sender?.confirmed_linkedin_sends_count !== undefined
    return { enabled, eligible }
  }
  const active = (id: string, urn: string) => {
    if (!current() || !store.available || id !== panel.sender?.connection_id || urn !== panel.sender?.member_urn ||
        !panel.sender.can_send) throw updated()
  }
  const keys = () => `li:${random()}`
  const consent = (enabled: boolean) => enabled ? "Use the exact text for learning only after confirmed delivery." : "Learning is off."

  async function enroll(cards: Card[]) {
    const sender = panel.sender
    const { enabled, eligible } = learningReview()
    if (!sender || !cards.length || cards.some(c => c.state !== "new" || c.connection_id !== sender.connection_id)) throw updated()
    const id = sender.connection_id
    const review = await reviewEnrollment(api, id, cards, { learning: enabled })
    active(id, review.sender.member_urn)
    if (!review.rows.length) {
      await store.update(q => {
        const skip = new Set(review.skipped.map(r => r.row_id))
        for (const card of q.cards) if (skip.has(card.row_id) && card.state === "new") {
          card.state = "skipped"
          card.detail = "Already in LinkedIn People."
        }
      })
      panel.message = "These people are already in LinkedIn outreach."
      return
    }
    const exact = [
      `From ${review.sender.display_name} · ${review.sender.member_urn}`,
      `${review.rows.length} ${review.rows.length === 1 ? "recipient" : "recipients"} · ${review.campaign.name}\n${policySummary(review.policy)}`,
      `Track until ${review.track_until}. Personal message delay: ${review.campaign.follow_up_delay_seconds} seconds after acceptance.`,
      ...review.rows.map(c => [
        `${c.name} · ${c.profile_url}`,
        c.first_name ? `Add to workspace contacts if new: ${c.first_name} · ${c.company}` : "",
        `Invite note\n${c.invitation_note}\nAfter acceptance\n${c.first_message || noPersonalMessage}`,
      ].filter(Boolean).join("\n")),
      ...review.skipped.map(c => `Skip ${c.name} · ${c.profile_url} (already present)`),
    ].join("\n\n")
    if (enabled) await verifyLearning()
    if (!await decide("Review & enroll", exact, `Enroll ${review.rows.length}`, consent(review.learning && eligible()))) return
    active(id, review.sender.member_urn)
    if (enabled) await verifyLearning()
    const results = await submitEnrollment(api, review, keys(), async (key, request) => {
      const personal = Array.isArray(request.rows) && request.rows.some(row => record(row) && row.voice_confirmation === true)
      if (personal) await verifyLearning()
      await store.update(q => {
        active(id, review.sender.member_urn)
        if (personal && !eligible()) throw updated()
        lockRows(q, key, request, review.sender.member_urn)
      })
      if (!personal) active(id, review.sender.member_urn)
    }, (key, rows) => store.update(q => settleRows(q, key, rows)), eligible, async (key, retry) => {
      try {
        if (retry) {
          const latest = await readSender(api, id)
          if (!latest.learningAvailable || latest.sender.member_urn !== review.sender.member_urn ||
              latest.sender.display_name !== review.sender.display_name) throw updated()
        }
        await verifyLearning()
        active(id, review.sender.member_urn)
        if (!eligible()) throw updated()
      } catch {
        await store.update(q => {
          for (const card of q.cards) if (card.key === key) {
            if (card.state !== "checking") throw updated()
            card.state = "new"
            delete card.key
          }
          q.enrollments = q.enrollments.filter(e => e.key !== key)
        })
        throw new Refusal("approval_changed")
      }
    })
    if (review.skipped.length) {
      const skip = new Set(review.skipped.map(c => c.row_id))
      await store.update(q => {
        for (const card of q.cards) if (skip.has(card.row_id) && card.state === "new") {
          card.state = "skipped"
          card.detail = "Already in LinkedIn People."
        }
      })
    }
    const n = results.filter(r => r.state === "enrolled").length
    panel.message = `${n} enrolled. ${results.find(r => r.state === "checking" || r.state === "blocked")?.detail ?? "See All for details."}`
    panel.filter = "All"
  }

  async function activate(card: Activation) {
    active(card.sender, card.review.sender.member_urn)
    if (card.state !== "new" || store.value.activations.some(a => a.sender === card.sender && a.state === "checking")) throw updated()
    const review = await reviewSequence(api, card.sender, card.review)
    if (JSON.stringify(review) !== JSON.stringify(card.review)) throw updated()
    const exact = `From ${review.sender.display_name} · ${review.sender.member_urn}\nRevision ${card.revision}\n\n${sequenceSummary(card)}`
    if (!await decide("Activate this sequence?", exact, "Approve sequence",
      "S’more schedules the approved steps, keeps account exceptions and stops on reply.")) return
    active(card.sender, review.sender.member_urn)
    const result = await applySequence(api, review, keys(), (key, request) => store.update(q => {
      active(card.sender, review.sender.member_urn)
      lockActivation(q, card, key, request)
    }))
    await store.update(q => {
      const entry = q.activations.find(a => a.sender === card.sender && a.revision === card.revision)
      if (!entry || entry.state !== "checking") throw updated()
      Object.assign(entry, result)
    })
    panel.message = result.detail
  }

  async function settle(key: string, receipt: Receipt) {
    await store.update(q => {
      const reply = q.replies.find(r => r.key === key)
      if (!reply || ["sent", "blocked"].includes(reply.receipt.state) ||
          (reply.receipt.runId && reply.receipt.runId !== receipt.runId) ||
          (reply.receipt.receiptId && reply.receipt.receiptId !== receipt.receiptId)) throw updated()
      reply.receipt = receipt
    })
  }

  const polling = new Set<string>()
  async function poll(reply: Reply) {
    const { key, args, receipt } = reply
    if (!receipt.receiptId || ["sent", "blocked"].includes(receipt.state) || polling.has(key)) return
    polling.add(key)
    try {
      const result = await pollReply(api, receipt.receiptId, args, receipt.runId)
      await settle(key, result)
      return result
    } finally { polling.delete(key) }
  }

  async function send() {
    const { selected, thread, sender } = panel
    const { enabled, eligible } = learningReview()
    if (!selected || !thread || !sender || pendingReply(store.value, sender.connection_id, thread.conversation_urn)) throw updated()
    const preview = reviewReply(sender, thread, panel.reply.Text())
    const verify = async () => {
      const { sender: confirmed, learningAvailable } = await readSender(api, sender.connection_id)
      active(sender.connection_id, confirmed.member_urn)
      if (confirmed.member_urn !== sender.member_urn || confirmed.display_name !== sender.display_name ||
          thread !== panel.thread || preview.body !== panel.reply.Text() || selected !== panel.selected) throw updated()
      return learningAvailable
    }
    if (enabled) await verifyLearning()
    const optedIn = enabled && await verify() && eligible()
    const exact = `From ${sender.display_name} · ${sender.member_urn}\nTo ${conversationName(selected)} · ${selected.recipient_urn}\n\n${preview.body}`
    if (!await decide(preview.additional_message ? "Send a follow-up?" : "Send this reply?", exact,
      preview.additional_message ? "Send follow-up" : "Send reply", consent(optedIn))) return
    active(sender.connection_id, sender.member_urn)
    if (enabled) await verifyLearning()
    const available = await verify()
    const inbox = await listConversations(api, sender.member_urn)
    active(sender.connection_id, sender.member_urn)
    const args = optedIn && available && eligible() ? reviewReply(sender, thread, preview.body, true) : preview
    if (thread !== panel.thread || args.body !== panel.reply.Text() || selected !== panel.selected) throw updated()
    const latest = inbox.find(row => row.urn === args.conversation_urn && row.recipient_urn === selected.recipient_urn)
    const anchor = thread.messages.at(-1)
    const last = latest?.last_message
    if (latest?.pending?.some(message => message.state === "send_unknown")) {
      panel.conversations = inbox
      panel.selected = latest
      panel.thread = { ...thread, deliveryUncertain: true }
      throw new Refusal("send_unknown")
    }
    if (!last || conversationName(latest) !== conversationName(selected) || !sameMessage(last, anchor) ||
        last.conversation_urn !== args.conversation_urn || last.recipient_urn !== selected.recipient_urn) {
      panel.thread = undefined
      throw new Refusal("conversation_changed")
    }
    const key = keys()
    if (args.voice_confirmation) await verifyLearning()
    await store.update(q => {
      active(sender.connection_id, sender.member_urn)
      if (args.voice_confirmation && !eligible()) throw updated()
      lockReply(q, key, args)
    })
    if (!args.voice_confirmation) active(sender.connection_id, sender.member_urn)
    const beforeSend = async (retry: boolean) => {
      try {
        if (retry && !await verify()) throw updated()
        await verifyLearning()
        active(sender.connection_id, sender.member_urn)
        if (!eligible()) throw updated()
      } catch {
        await store.update(q => {
          const reply = q.replies.find(r => r.key === key)
          if (reply?.receipt.state !== "checking" || reply.receipt.receiptId) throw updated()
          q.replies = q.replies.filter(r => r !== reply)
        })
        throw new Refusal("approval_changed")
      }
    }
    let result: Receipt
    try {
      result = await dispatchReply(api, args, key, args.voice_confirmation ? beforeSend : undefined)
    } catch (e) {
      if (e instanceof Refusal && (e.code === "conversation_changed" || e.code === "activity_conflict")) {
        panel.thread = undefined
        panel.reply.SetText("")
      }
      const detail = classifyRefusal(e)
      if (detail) await settle(key, { state: "blocked", detail })
      throw e
    }
    await settle(key, result)
    panel.reply.SetText("")
    const pending = store.value.replies.find(r => r.key === key)
    if (pending?.receipt.receiptId) result = await poll(pending) ?? result
    panel.message = result.detail || (result.state === "sent" ? "Delivered." : "Checking delivery. No need to send again.")
  }

  async function checkReplies(id: string) {
    const pending = store.value.replies.filter(r => r.args.connection_id === id && r.receipt.receiptId &&
      !["sent", "blocked"].includes(r.receipt.state))
    const results = await Promise.allSettled(pending.map(poll))
    for (const result of results) if (result.status === "rejected") throw result.reason
  }

  const checking = new Set<string>()
  async function check(id: string) {
    if (checking.has(id)) return
    checking.add(id)
    try { await reconcile(id) }
    finally { checking.delete(id) }
  }
  async function reconcile(id: string) {
    const { enrollments, cards, activations } = store.value
    const pending = new Set(cards.filter(c => c.state === "checking").map(c => c.key))
    for (const entry of enrollments) {
      if (entry.request.connection_id !== id || !pending.has(entry.key)) continue
      const rows = await reconcileEnrollment(api, entry.request, entry.sender_urn)
      await store.update(q => settleRows(q, entry.key, rows))
    }
    for (const a of activations) {
      if (a.sender !== id || a.state !== "checking" || !a.request) continue
      const result = await reconcileSequence(api, a.request, a.review.sender)
      await store.update(q => {
        const entry = q.activations.find(row => row.key === a.key && row.state === "checking")
        if (entry) Object.assign(entry, result)
      })
    }
  }
  return { enroll, activate, send, check, checkReplies }
}
