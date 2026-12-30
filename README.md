# S’more LinkedIn

Ask **Ollie** in Camp Team to find people who fit your ideal customer profile, show what prompted each suggestion, and prepare invitations and follow-ups. Open `/smore-linkedin` or press `Alt+Shift+L` to review outreach, read your inbox, or change settings. Only an explicit confirmation in the sidebar can enroll recipients, activate a sequence, or send a reply.

## Get connected

If Camp already includes S’more LinkedIn, open a local chat and choose `/smore-linkedin` in the header or use the shortcut. For a development installation, run `sh install.sh` from this checkout, then open Desktop and review the plugin permissions. `sh install.sh --uninstall` removes the link to this checkout. Camp provides `openwork-python` for browser sign-in, Ollie’s local connection and file access.

1. Choose **Full sign-in** to send replies and approve outreach, or **Read-only sign-in** to browse your inbox and activity. Approve your workspace in the browser. If the browser can’t return to the sidebar, select **Paste return address** and paste the complete return address there.
2. In Camp, approve the workspace you selected in Camp and choose **Use Camp workspace**. The standalone plugin finds the workspace you approved automatically. If it can’t verify access, choose **Try again**.
3. Choose a connected LinkedIn sender. A standalone read-only session keeps this choice in memory. To change senders, open **Settings**. If none are available, follow **Connect LinkedIn in S’more**, then reload. Check the sender’s working hours, time zone and account limits. **Edit in S’more Settings** opens the website.

Full sign-in requests LinkedIn outreach read, send and cancel permissions, activity and inbox read access, automation write and approval, outbound list read access and research read access. Some actions require workspace administrator approval or enabled features. **Read-only sign-in** requests only the three LinkedIn read permissions. You can still review stored conversations when a fresh check is unavailable.

## Work with Ollie

Open the menu next to **Ollie** in Camp Team and choose chat. Start with a request like “Find design leaders at UK companies hiring their first product designer. Show me the market size before finding leads.” Agree on the sender, audience, signals and follow-up preferences. Ollie keeps the agreed targeting in `playbook.md` and the local ICP file. Discovery can use workspace credits. There is no client credit, daily item or per-run limit. S’more checks the workspace balance and applies the sender’s activity policy.

If you approved research access and S’more is still loading its research tools, Ollie checks the list again after 1, 2, 4 and 8 seconds. These checks do not run searches. If the tools remain unavailable, Ollie opens with the available actions and checks again on reconnect.

- **Outreach:** Open a profile and its source, check the quoted evidence and observation time, then edit or skip the lead. `icp_match` means the profile fits your criteria without a separate trigger. Use a short factual opener. An invitation needs an approved, nonempty note within the sender’s limit, up to 300 characters. The optional after-accept message can be up to 1,000 characters.
- **Review & enroll:** Review one person or all new leads. Check the sender, policy, recipients, tracking period and exact text before confirming. An empty personal message leaves previously approved account messages and sequences in place. If Ollie found an explicit first name and matching company on the profile, the review shows the details S’more can add for a new workspace contact. Existing contacts stay unchanged. S’more holds template steps with missing values until you correct the contact in People. Cancel to leave the review without enrolling anyone.
- **Sequences:** Ask Ollie to prepare the after-accept, follow-up, email request and thank-you messages. Templates can use `{first_name}` and `{company}`. Ollie needs a person already in LinkedIn People to preview the saved text. Check the filled previews and delays, then choose **Approve sequence** to activate the reviewed revision. S’more retains sender exceptions and stops on reply. Requesting an email address sends a LinkedIn message.
- **Inbox:** Choose **Waiting on you**, **All** or **Done**. **Refresh** requests a fresh check when available and shows stored conversations while you wait. Open a thread to see the invitation and message history. **Mark done** and **Waiting on you** change the conversation status. Type in the empty reply box or press `Mod+Alt+M` to start or stop local dictation. Links are allowed. Review your reply or follow-up against the latest message before sending.

**Tick now** checks the sender, policy, inbox pages and pending approvals. Hourly checks start off. On a Camp build with Ollie support, use `/ollie-routines` to schedule or pause **Signal hunt** and **Inbox check**. Both start off. Routines use the chat model and can spend workspace credits. If a charge is uncertain, check it in S’more before repeating a lookup.

## Delivery, learning and privacy

An approval and its unique key are saved before submission. If you see **Checking**, use **Check status** or **Check delivery**. These checks only read the existing request’s status. If a receipt is missing, verify the original campaign or conversation in S’more. Keep the queue file intact while any result is uncertain.

Reconnecting the same LinkedIn member under a new connection keeps pending replies and sequence approvals locked. Older replies may lack a member ID. In that case Ollie keeps the conversation locked and hides the pending text on a different connection. After a new Camp sign-in, Ollie can also block a repeat approval in the same session if it can’t verify who owns an earlier record. Check the original conversation or sequence in S’more. Ollie keeps the other profile’s messages private.

Signing out of the LinkedIn panel cancels pending confirmations across local windows. If another standalone window is saving, reload after it finishes. Returning to the original session saves any known outcome for an unchanged approval and keeps edits to other conversations.

If Ollie disconnects, the Camp inbox stays read-only until Ollie reconnects and loads the saved approvals. Reconnecting waits for any pending approval or preference save. **Check delivery** and **Check status** can read new results while an hourly inbox or policy update is still running. A failed delivery check leaves that reply pending while other conversations continue to update. If S’more reports that a conversation changed, refresh it. A new or edited message opens with an empty reply box.

If S’more refuses a request because of a sending window, limit, credit shortage, paused workspace or expired approval, check the reason in the thread or under **Outreach → All**. Once the restriction clears, review your reply again or ask Ollie to prepare the affected leads or sequence again. Confirm the new review explicitly. Refreshing alone never resubmits a request.

**Learn from confirmed sends** starts off. When enabled, the confirmation explains which text will count. S’more uses the final, approved text and relevant signal or conversation context only after delivery is confirmed. Drafts, automatic template messages and uncertain deliveries do not count. If S’more doesn’t report a confirmed count for your sender, learning stays inactive and you can still review and send ordinary messages. Personalization starts at 100 confirmed sends by default. Only you can change the active threshold in **Settings**. Use any positive whole number. Ollie can record a preference in the playbook without changing this setting. Turning learning off stops new contributions and personalized drafting.

The plugin calls `https://app.makesmores.com/api/v1/mcp` with a workspace-bound OAuth grant. The OS keychain entry is `smore.oauth.smore-linkedin`. **Switch workspace** opens Camp’s workspace chooser. Changing accounts, switching workspaces or signing out of Camp disconnects the previous grant. Approve access again if prompted. **Sign out** in the LinkedIn panel disconnects Ollie and removes the local grant. If prompted, finish revoking access under **S’more Settings → Connections → MCP and API**. Check **Automations** if Camp cannot confirm that a scheduled routine paused.

Keep Ollie’s folder private. Its playbook and `.opencode/smore-linkedin-icp.json`, `.opencode/smore-linkedin-queue.json` and `.opencode/smore-linkedin-settings.json` contain plaintext targeting, prospects, messages, approval records and preferences. Keep these out of version control. The sidebar separates data by workspace, directory and session. A standalone installation outside Camp uses the current local session’s folder. Choose a folder only you can access. The host’s default permissions can allow other local users to read new files in a shared folder.

## Development

Use Bun 1.4.4, Node 22.23.4, Python 3.12 and Git. The tests use fixtures, temporary folders and local callbacks. They require no account or live delivery.

```sh
bun install --no-save
bun run verify
node --experimental-strip-types --test test/adapter.test.ts test/inbox.test.ts test/rules.test.ts test/core.test.ts test/contract.test.ts
```

Node runs the offline sidebar, authentication, queue, approval, inbox, installer and registration tests with Python and the built-in Node libraries. Run `bun run verify` for the full suite, including strict TypeScript, the source scanner, Desktop schema validation and sync tests. From a committed checkout, `bun run sync-camp -- ../smores-camp ../smore-plugin-template` runs Desktop’s sync script, compares the bundled files with `gui/` and verifies the revision and license in the notices. Use a trusted template checkout with its development dependencies installed.

Do not add or retain code comments.
