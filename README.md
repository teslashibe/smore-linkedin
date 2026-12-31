# S’more LinkedIn

Find active LinkedIn prospects, review invitations and answer messages in OpenCode Desktop or S’more Camp

Open `/smore-linkedin` or press `Alt+Shift+L`. Only an explicit confirmation in the sidebar can enroll recipients, activate a sequence or send a reply. The plugin keeps the `smore-linkedin` ID so upgrades can find your existing sign-in and approvals.

## Get connected

In OpenCode Desktop, use a release of the app that supports GUI plugin contract 1.22. Unpack the release into a permanent folder or clone this repository. From that folder run `sh install.sh`, then reopen Desktop and review the permissions. The installer links both the sidebar and the [lead skill](gui/skills/smore-linkedin-leads/SKILL.md) in your OpenCode configuration. Run it again after upgrading. `sh install.sh --uninstall` removes only this installation’s links. Camp builds that bundle the plugin can open it directly from a local session.

Camp supplies `openwork-python` for the browser callback. Standalone users can use **Paste return address** when the callback helper is unavailable. The research helper requires Python 3.11 or later and a separate authorized S’more API key in `SMORE_API_KEY` or the macOS Keychain service `smore-api-key`. You can also use an authorized S’more MCP connection. The skill never reads your panel token.

1. In standalone Desktop, choose **Sign in** and approve your workspace in the browser. If the browser can’t return to the sidebar, select **Paste return address** and paste the complete return address there. The plugin finds the approved workspace automatically. If it can’t verify access, choose **Try again**.
2. In Camp, select your workspace in **Settings → S’more account**. The panel uses Camp’s shared sign-in when available. If it asks you to sign in separately, approve that workspace in the browser and choose **Use Camp workspace**.
3. Choose a connected LinkedIn sender. To switch senders, use the dropdown at the top of **Dashboard** or **Inbox**, or open **Settings**. A standalone read-only session keeps this choice in memory. If no senders appear, follow **Connect LinkedIn in S’more**, then reload. Check the sender’s working hours, time zone and account limits. **Edit in S’more Settings** opens the website.

To change workspaces, scroll to **S’more workspace** at the bottom of the plugin’s **Settings** tab and choose **Switch workspace**. In standalone Desktop, confirm sign-out and approve the new workspace in your browser. In Camp, this opens the workspace picker. Saved drafts stay with their original workspace and chat.

Sign in requests LinkedIn outreach read, send and cancel permissions, activity and inbox read access, automation write and approval, outbound list read access and research read access. Your workspace determines which actions you can use. If you have a saved read-only session, sign out and sign in again to request all permissions. You can still review stored conversations when a fresh check is unavailable.

## Check activity and manage leads

**Dashboard** opens first. Compare the last 7, 30 or 90 days with the previous period in your sender’s time zone. Meeting counts use conversations marked **Meeting booked**.

**Ready in Outbox** lists campaigns with drafts to review, largest queue first. **Other campaigns** follows in alphabetical order. Loading invitation, acceptance and reply totals leaves the ready campaigns in place. Select a campaign to see its leads, then choose **Open in Outbox** to review its drafts.

In **Leads**, select a prospect to review their activity or change their local status: New, Open, Working, Qualified or Unqualified. Accepted and Replied show LinkedIn activity. Open a draft in **Outbox** to edit the invitation before you approve it.

## Comment on the plugin

Open a local chat, then choose **Debug → Comment** in the LinkedIn panel. On narrow screens, look for the code icon next to Refresh. Click a control, drag a rectangle or leave the selection empty to comment on the whole panel. Describe the change and choose **Add to chat**. You can add more comments before sending. Choose **Debug** again to hide the toolbar.

While **Comment** is on, selecting a control leaves its usual action untouched, even on an approval screen. The quote includes your words, the panel and any selected coordinates. Where possible, it identifies the control and its source file. The plugin leaves out screenshots, sender details, prospect names and message text. To edit the installed copy and get line numbers for unique matches, open the folder you installed from as your chat workspace.

## Find prospects and review invitations

Ask the `smore-linkedin-leads` skill to “Find three active prospects like the people who reply to our campaigns.” The skill asks whether to analyze all senders in your workspace, the selected sender or a subset. It recommends all senders and shows pooled and individual results. It checks previous contacts across the whole workspace regardless of the analysis scope. Research and writing can use workspace credits.

In **Lists**, search by list, prospect or company. Select a list to see who needs a note, which campaign will receive the leads and which limits, hours and delays apply to your sender. Standalone Desktop checks for a staged list when the session loads. Use **Import drafts** for a list prepared while the panel was open. The plugin verifies the workspace, session, connection and LinkedIn member, then checks LinkedIn People and existing cards for duplicates.

Choose an active workspace campaign or leave **Account campaign only** selected to use the sender’s defaults. Renaming a list leaves the campaign untouched. Select a prospect to open their draft or use **Open in Outbox** to review the whole list.

**Set campaign** can also give drafts a local campaign name. Review checks for an exact match in your workspace. If several campaigns match, choose one in **Lists**. If none match, the review shows **Account campaign only**. You can cancel and create the workspace campaign first.

Owners and admins can use **Create campaign**. An exact match selects an existing campaign. For a new name, review the empty campaign and approve a separate browser sign-in for `admin:write` and `linkedin:outreach:read`. The plugin checks the workspace and discards this sign-in after the request. If S’more doesn’t support automatic revocation, remove **S’more LinkedIn campaign creation** in **Settings → Connections → MCP and API**. Your usual sign-in stays connected. Creating a campaign never enrolls anyone or resumes sending.

Write your first 100 invitation notes and first 100 personal messages after acceptance yourself. The skill checks delivered counts for the selected sender and asks you to confirm authorship. Until then, it stages profiles with empty writing fields. Once you qualify, you can authorize separate prose-1 batches for invitations and second messages. Batch processing can take up to eight hours. You still edit and approve the exact text before enrollment.

- **Outbox:** Open the profile and source, check the evidence, then edit or skip the lead. `icp_match` means the profile fits your criteria without a separate trigger. An invitation needs a nonempty note within the sender’s limit, up to 300 characters. The optional message after acceptance can be up to 1,000 characters.
- **Review & enroll:** Check the sender, campaign, policy, recipients, tracking period and exact text. An empty personal message leaves previously approved account messages and sequences in place. The review shows any details S’more can add for a new contact. Existing contacts stay unchanged. Cancel to leave the review without enrolling anyone.
- **Sequences:** In Camp, ask your teammate to prepare the messages after acceptance, follow-up, email request and thank-you. Templates can use `{first_name}` and `{company}`. Preview them with a person in LinkedIn People. Check the text and delays before choosing **Approve sequence**. S’more retains sender exceptions and stops on reply.
- **Inbox:** Search by name or company within the selected sender’s conversations. The counts for **Needs reply**, **Waiting on them**, **Meeting booked** and **All** follow your search. **Refresh** requests a fresh check when available. In a wide panel the first conversation opens beside the list and stays open while you search. In a narrow panel, scroll sideways to see all the tabs and use **← Inbox** to return from a conversation.
- **Replies:** Read the invitation and message history, then type a reply or press `Mod+Alt+M` to start or stop local dictation. Links are allowed. Check the recipient, sender and exact text before confirming. **Mark done** keeps the conversation under **All**. **Needs reply** puts it back on your list.

**Refresh** in Outbox checks the sender, policy, inbox pages and pending approvals. Hourly checks start off. In Camp, you can schedule **Signal hunt** and **Inbox check**. Both start off. If a charge is uncertain, check it in S’more before repeating a lookup.

## Delivery, learning and privacy

An approval and its unique key are saved before submission. If you see **Checking**, use **Check status** or **Check delivery**. These checks only read the existing request’s status. If a receipt is missing, verify the original campaign or conversation in S’more. Keep the queue file intact while any result is uncertain.

Reconnecting the same LinkedIn member under a new connection keeps pending replies and sequence approvals locked. When an older record lacks a member ID, the panel hides the pending text on other connections and blocks repeat approval. Check the original conversation or sequence in S’more.

Signing out of the LinkedIn panel cancels pending confirmations across local windows. If another standalone window is saving, reload after it finishes. Returning to the original session saves any known outcome for an unchanged approval and keeps edits to other conversations.

If the Camp teammate disconnects, the inbox stays read-only until saved approvals load again. **Check delivery** and **Check status** can read new results while an hourly inbox or policy update is running. A failed delivery check leaves that reply pending while other conversations continue to update. If S’more reports a changed conversation, refresh it and review the new message.

If S’more refuses a request, check the reason in the thread or under **Outbox → All**. Once the restriction clears, prepare a fresh review. Refreshing alone never resubmits a request.

**Learn from confirmed sends** starts off. When enabled, S’more uses the approved text and relevant signal or conversation context only after confirmed delivery. Drafts, automatic template messages and uncertain deliveries do not count. Personalization starts at 100 confirmed examples by default. Changing that threshold in **Settings** does not change the two writing milestones. Turning learning off stops new contributions and personalized drafting. You can still request ordinary batches once you qualify.

Standalone Desktop calls `https://app.makesmores.com/api/v1/mcp` with a workspace-bound OAuth grant. The OS keychain entry is `smore.oauth.smore-linkedin`. **Sign out** removes the local grant. If prompted, finish revoking access under **S’more Settings → Connections → MCP and API**. With Camp’s shared sign-in, **Sign out** opens Camp account settings. Changing accounts or workspaces disconnects the previous session. Check **Automations** if Camp cannot confirm a scheduled pause.

Standalone Desktop stores plaintext approvals, preferences, targeting and inbox history in the private plugin data directory. It separates workspaces, folders and sessions. With write access it copies the active session from `.opencode/smore-linkedin-{queue,settings,icp}.json` and removes the old file only after verifying every session in it. Keep any remaining copies private and out of Git. Camp keeps its managed teammate folder.

The inbox cache keeps up to four sender and session combinations and 20 recent threads per combination. Saved messages appear while the plugin checks for updates. Five consecutive matching records let it reuse older pages for up to an hour. Older changes may take that long to appear. **Refresh** checks every page. Cached entries older than seven days are ignored. Signing out leaves local records on this device.

Standalone Desktop saves Dashboard activity, campaigns, account status and LinkedIn People in the private plugin data directory when you’ve granted full access. It keeps up to four snapshots, each tied to a workspace, folder, session and sender. Dashboard, Leads and Lists reuse these records for up to seven days. Choose **Refresh** to get the latest records. If a request fails, you can still see the last saved results. Camp reuses records in memory while the panel is open.

## Development

Use Bun 1.4.4, Node 22.23.4, Python 3.12 and Git. The tests use fixtures, temporary folders and local callbacks. They require no account or live delivery.

```sh
bun install --no-save
bun run verify
node --experimental-strip-types --test test/adapter.test.ts test/inbox.test.ts test/rules.test.ts test/core.test.ts test/contract.test.ts
```

Node runs the offline sidebar, authentication, queue, approval, inbox, installer and registration tests with Python and the built-in Node libraries. Run `bun run verify` for the full suite, including strict TypeScript, the source scanner, Desktop schema validation and sync tests. From a committed checkout, `bun run sync-camp -- ../smores-camp ../smore-plugin-template` runs Desktop’s sync script, compares the bundled files with `gui/` and verifies the revision and license in the notices. Use a trusted template checkout with its development dependencies installed.

Do not add or retain code comments.

## Public API gaps for inbox parity

The plugin uses the public MCP tools `smore_list_linkedin_conversations` and `smore_get_linkedin_conversation`. The public REST equivalent is `GET /api/v1/linkedin/conversations`, with `view=messages` for a thread. The website has a separate inbox view. These differences explain why the same sender can see different counts or actions.

| Web inbox feature | What the plugin can do today | What the public API would need |
| --- | --- | --- |
| Search and tab counts | Fetch every page for one sender, search names and companies locally, then count the results. **All** includes tracked invitations that have no thread yet. | Accept `q` and `filter` alongside the sender and cursor. Return all four counts for the same search across pages, with the web inbox’s rules for which threads qualify. |
| Conversation stage | Use `needs_reply`, explicit marks and the direction of the last confirmed human message. The sidebar treats `waiting_on_us` as **Needs reply**. Done and unclassified rows appear under **All**. | Return the web inbox’s computed `status`, including its handling of declines, auto-replies, earlier meeting marks and messages that need no answer. Include the latest human message separately when an invitation or system event is newer. |
| Sender picker and reconnect warning | List connections and choose an account. Reads and approvals stay with that sender. | Include the inbox sender list with owner names, disconnection times and counts across accessible senders. The plugin would also need an **All senders** view that binds each reply to its original sender. |
| Drafted reply | Write and review a reply. The drafting tools can generate new text. A team member can create a draft through `POST /api/v1/linkedin/reply-drafts`. | Let an authorized person read the saved inbox draft, `has_draft`, options, rationale, state and failures. Expose approve, edit and discard decisions bound to the draft and latest inbound message, with duplicate and stale approval checks. |
| Delivery history | Show pending messages and check a known receipt with `smore_get_linkedin_reply`. | Include the thread’s reply history with reply, draft and outbox IDs, scheduled time, failure details and any owner resolution. This lets another device explain what happened without a local receipt. |
| Follow-ups and meetings | Show a meeting mark when present. A mark alone cannot confirm a calendar event. | Return `waiting_since`, `follow_up_at`, meeting time and calendar confirmation for the thread. |
| Email handoff | Read limited email status. The public API supports marking a move to email and team-member creation of email drafts. | Return the shared address, move time, mailbox availability and saved email draft with retry and failure details. Expose the person’s approve and discard actions. |

The public API already supports marking a meeting booked, clearing a mark and undoing a move to email. Those controls are absent from this sidebar. The plugin also omits the website’s right-hand contact panel by design.

For standalone sign-in, LinkedIn gets the approved workspace ID from the connection settings link and verifies it with `tools/list`. A read-only way to identify the workspace attached to any OAuth grant would let other plugins do the same without a channel-specific link, an administrator scope or a manual ID.

Checked on 30 December 2026 at `e472bec57`. The comparison covers the web inbox types (`frontend/lib/linkedin-inbox.ts`), REST routes (`cmd/api/linkedin_api.go`), MCP schemas (`internal/mcpadapter/linkedin_activity.go`) and the two queries in `internal/linkedinactivity/conversations.go` and `internal/linkedinactivity/inbox.go`.
