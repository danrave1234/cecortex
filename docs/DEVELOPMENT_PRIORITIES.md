# Cece development priorities

13 December 2026 · Applies to web and mobile. [Release checks](RELEASE_CHECKLIST.md) track what has actually run against live services.

## P0 · Core assistant

Use one business task to test the whole flow. Start with two test customers who share a first name. Read an inquiry, identify the customer, recall their preference, prepare a reply and propose a meeting. Cancel a countdown, approve a fresh action, then simulate losing its response. The second status check must leave the provider with just one copy.

| Priority | Capability | Implemented locally | Evidence still needed |
| --- | --- | --- | --- |
| P0 | Reliable business memory and contextual reasoning | Workspace-scoped facts, correction history removal, topic and client follow-ups, clarification when ambiguous | Pilot with realistic names, corrections and changing workspace permissions |
| P0 | Facebook Page and Messenger integration | Page posts, engagement and comments. Optional Page inbox search and thread reads. Reply drafts for human review | Meta grants and approved Page accounts. Outbound Messenger sending and background inbox sync are outside the current implementation |
| P0 | Gmail reading, drafting and sending | Search, read, draft and send with account and permission checks | External Google consent, delivery and reconciliation on a test mailbox |
| P0 | Google Calendar scheduling | Calendar reads, event proposals and creation. Guest review, offset and date checks | Test calendars and guests across time zones, including daylight saving transitions |
| P0 | Action execution, verification and approval | Server-issued Google proposals, single-use claims, permission checks, countdown cancellation and receipt lookup | Staging migration, concurrent sessions and a real provider timeout. Current coverage is Google writes only |

## P1 · Business operations

| Priority | Feature | First useful result |
| --- | --- | --- |
| P1 | Unified customer database and lead tracking | Link an inquiry, contact details, history and next step. Review possible duplicates before merging people |
| P1 | Business strategy capture and analysis | Save goals, constraints and targets. Cite business records behind each recommendation |
| P1 | Automated follow-ups | Review a due list and message before sending. Stop on reply, opt-out or cancellation |
| P1 | Daily business briefings | At the chosen local time, summarize appointments, pending replies and overdue commitments with source links |
| P1 | Instagram and WhatsApp integration | Connect an approved business account, identify the channel and draft a reply for review |

## P2 · Expansion

| Priority | Feature | First useful result |
| --- | --- | --- |
| P2 | TikTok management and analytics | Read account metrics and prepare a post for review |
| P2 | Accounting and inventory integrations | Reconcile a read-only stock or invoice summary against source records |
| P2 | Advanced autonomous workflows | Preview a multi-step plan with explicit limits, cancellation and a verified result for each external action |

## Boundaries for the current build

- Client follow-ups use recent user messages. A saved name can clarify a read. A pronoun alone cannot authorize a deletion or automatic send.
- Messenger search checks up to 75 recent Page conversations and opens up to 20 recent messages in a thread. Personal Messenger accounts are excluded.
- Google write approvals are valid for 30 minutes. Automatic execution requires a current opt-in and a recent proposal. Email sends and event additions wait ten seconds, while an opted-in Gmail draft may save immediately. Invitations always require review.
- An uncertain provider response must be checked in Gmail or Calendar before trying a fresh request. A provider ID verifies acceptance of a write. Email delivery and attendance require separate checks.
- The 25-send limit reserves capacity before a Gmail send. An interrupted or failed attempt can consume a slot. An approval is scoped to one proposal. A fresh request creates a new proposal.
