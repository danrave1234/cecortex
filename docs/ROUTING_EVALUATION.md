# Cece routing evaluation

Local implementation, 17 December 2026. The release on the server has not changed.

## What runs

The chat route still uses the workspace model selected by an admin or the approved server default. An unknown server default cannot start inference. The workspace choices and the private project requirement are unchanged. Only the existing Chat Completions adapter can dispatch a request.

Board lookups, quick replies, direct recall, navigation and simple two-operand arithmetic can skip inference. The arithmetic parser accepts decimal inputs up to six places and marks rounded answers. These turns can use free speech output when requested. Edge speech still sends text to a remote service. One-shot paid transcription is a separate user choice.

The shadow router classifies the redacted current message by keywords. It records Luna for routine structured replies, Terra for comparisons and Sol for reconciliation. It has no credentials or execution path. Model names in a prompt, Brave mode and the admin balance exemption cannot enable a candidate. Astra remains disabled. Even an identified capability gap, failed cheaper attempts, explicit approval and a sufficient cap only qualify it for review.

## How to interpret a turn

- The chat log contains counts, the approved model, the workspace ID, the rules version and routing metadata. It omits prompts, history text, excerpts, replies and upstream error bodies.
- Only reported provider usage enters the existing ledger. The approved model determines the charge. A turn with no receipt has a log entry and no invented charge. A later failure retains earlier receipts.
- `metadata.routing` records the model loop outcome and duration, history length, cache hits, receipt count, attempted rounds, tool calls and unique reads. A reply outcome means the adapter returned content. Validation, approvals and execution happen separately.
- `shadowCostUsdMicros` applies standard [candidate rates](https://developers.openai.com/api/docs/pricing/) to the approved model's reported token mix. It assumes unchanged token counts and cache hits and excludes separately billed cache writes. It is unknown when a receipt or remote tool fee is missing or aggregate text input exceeds 272,000 tokens. History is already in input. The text adapter receives no audio or images.
- A finite balance is checked before each round and before tool reads. A missing receipt stops additional paid rounds on that budget. The final request can exceed the opening balance. Concurrent turns still share the existing post-response ledger without an atomic reservation.
- Voice charges stay separate. Existing ElevenLabs billing remains unchanged pending reconciliation with the [public rate](https://elevenlabs.io/pricing/api) and the account plan.

## Offline checks

Run `pnpm --filter @cecortex/web exec vitest run test/model-routing.test.ts test/route-ledger.test.ts test/chat-runtime.test.ts test/chat.test.ts test/turn-notes.test.ts test/chat-assistant.test.ts test/agent-runtime.test.ts`. The tests substitute provider replies, speech and external records.

| Case | Expected observation |
| --- | --- |
| Stock of 43 servings | A 60-person quote needs 17 more. A correction to 55 needs 12. The proposed discount stays pending and each turn presents one unsent draft. |
| Invoices A7 and B4 | Count A7 once after partial payment. On 17 December the overdue amount is 750 pesos. B4 becomes overdue the following day, bringing the total to 1,150 pesos. |
| Disconnected reference | Show unavailable, skip the second model round and offer no reminder. |
| Corrected or removed note | Use the latest revision among retrieved notes. Show the source title and local date. A revoked permission skips retrieval. |

Business fixtures replay scripted proposals through the real guardrails. They do not establish autonomous invoice reconciliation, inventory connectivity, cross-turn draft replacement or model accuracy.

## Before enabling more providers

1. Check project access, region, streaming events, schemas, tool support, rate limits and actual prices. Test a separate Responses adapter where needed, including [Terra tool calls](https://developers.openai.com/api/docs/models/gpt-6.1-terra).
2. Compare the existing ElevenLabs voice against an opt-in [Realtime Mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini) prototype. Use English, Filipino and Taglish, realistic noise, names, dates, amounts, pauses and interruptions. Measure median and P95 time to first audible response, duplicate turns, recognition errors, accepted tasks and total cost. Require scoped sessions, a cap, teardown on background or reload and supervised writes.
3. Measure retrieval quality against the keyword baseline over the latest 12 notes, with at most four excerpts. Verify tenant isolation, deletion and correction before adding embeddings. The current MCP reader still accepts one fixed owner resource. Verify an approved read-only Drive or Sheets transport before enabling another connector.
