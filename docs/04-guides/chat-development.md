# Chat Development Guide

This guide describes the current rules for modifying Coach Watts chat.

The main constraint is simple: chat is no longer a single HTTP request/response flow. It is a durable workflow built around persisted `ChatTurn` state, in-app execution, websocket delivery, and database-backed recovery.

## 1. Mental Model

When a user sends a message:

1. the triggering message is persisted
2. a `ChatTurn` is created
3. the app runner claims and executes that turn
4. assistant drafts, tool results, and turn state are persisted incrementally
5. websocket events deliver live updates
6. HTTP message reloads act as recovery/fallback

Do not design chat code as if the request itself owns the entire response lifecycle.

## 2. Source of Truth

There are three different representations in the system, and they are not interchangeable.

### Persisted Chat History

Stored in the database as:

- `ChatMessage`
- `ChatTurn`
- `ChatTurnEvent`
- `ChatTurnToolExecution`

This is the recovery source of truth.

### UI Message State

Used by the page and chat components.

- optimistic user messages may exist briefly
- realtime deltas may update drafts before the next DB fetch
- UI must be able to recover from DB state at any time

### Model History

Used only for LLM execution.

- built from persisted room history
- normalized before sending to the model
- must preserve valid assistant/tool sequencing

## 3. Message Rules

### `ChatMessage`

Persisted roles in practice:

- `user`
- `assistant` (`senderId = ai_agent`)
- canonical `tool` (`senderId = system_tool`)

### Tool Results

Do not rely only on assistant metadata for tool history.

Tool results must be durably representable as canonical tool messages so future turns can rebuild valid model context.

Relevant files:

- [`server/utils/chat/history.ts`](../../server/utils/chat/history.ts)
- [`server/utils/ai-history.ts`](../../server/utils/ai-history.ts)
- [`server/utils/services/chatTurnService.ts`](../../server/utils/services/chatTurnService.ts)

## 4. Turn Lifecycle Rules

All execution-aware changes must respect `ChatTurn` lifecycle state.

Active states:

- `RECEIVED`
- `QUEUED`
- `RUNNING`
- `STREAMING`
- `WAITING_FOR_TOOLS`

Terminal states:

- `COMPLETED`
- `FAILED`
- `INTERRUPTED`
- `CANCELLED`

Rules:

- do not leave turns without a terminal outcome
- interrupted turns must remain resumable or retryable
- partial assistant content should be persisted, not lost
- UI typing state should follow turn state, not just transport state

## 5. Tool Calling Rules

### Live Turn

Within the same turn, tool results are returned directly into the model loop via the AI SDK tool system.

### Future Turns

For later context reconstruction, canonical tool messages must exist in persisted history.

### Idempotency

Mutating tools must remain idempotent across retries and restarts.

- Identical changes in one step run one after the other, and the second one gets the first one's result.
- A tool that succeeded is never recorded as failed. When its record can't be saved, the execution stays `STARTED`, which blocks a retry of the turn.
- `createTurnOnce` gives a message, or an approval, one turn even when it is sent twice at the same time.
- A retry returns the attempt that is already running for the message, under a lock on the lineage.

Use the turn-aware execution ledger:

- [`server/utils/chat/tool-execution.ts`](../../server/utils/chat/tool-execution.ts)

Do not add a mutating chat tool without checking:

- stable `toolCallId`
- lineage-aware idempotency behavior
- retry behavior
- duplicate side-effect safety

## 6. History Normalization Rules

Before sending history to the model:

1. remove invalid or duplicate assistant-side tool outputs if canonical tool messages exist
2. preserve valid assistant/tool ordering
3. merge consecutive roles where needed
4. avoid empty invalid message content
5. strip broken/orphan tool-call sequences if they would violate provider rules

Do not manually handcraft Gemini tool sequencing in random endpoints. Use the existing normalization helpers.

## 7. Transport Rules

### Current Intent

The intended chat transport model is:

- HTTP for submission
- websocket for live deltas and upserts
- HTTP polling only as fallback

Mobile companion clients mint the WS token with Bearer via `GET /api/websocket-token` (same short-lived token as cookie sessions). OAuth scopes are embedded in the token: `chat:read` is required to receive `chat_*` events, and `chat:write` is required for inbound `chat_message`. Do not introduce a separate SSE stream for chat.

### Important Consequence

A connected websocket is not the same as healthy chat realtime.

Chat polling should only back off when actual `chat_*` websocket events are being received, not merely because the socket is open.

Further rules:

- The client sends only the newest message. The server builds the history from the database.
- A text delta carries `textLength` (the length of the whole answer so far) and `runId`. A client that missed a delta notices it by the length and waits for the next upsert. A new `runId` replaces the draft of an earlier attempt.
- The draft is saved at most every 250 ms. Deltas write no event rows.
- A refused message (HTTP 4xx) goes back to the composer with its attachments. In a room that is not open it stays queued until the athlete returns. Other failures are retried after 5, 10 and 20 seconds, then only on the athlete's next action.
- `useQuickChat` (the small chat in the corner) has no websocket and polls the room until the turn ends. The response to `POST /api/chat/messages` never holds the answer.

## Turn Execution Rules

- The answer is the text of all steps, not only the last one that `onEnd` reports.
- `stopWhen` allows one step more than the tool limit. That last step runs with `toolChoice: 'none'`, so a turn that used all its tool steps still ends with an answer.
- Approvals come from `tool-approval-request` parts. A tool that failed is a `tool-error` part, never an approval.
- A turn is stopped after 60 seconds without progress, or 180 seconds in total.
- When the web app is stopped, for example by a release, it takes no more turns and gives the running ones 25 seconds. A turn that needs longer is handed over: the other copy starts it again about 20 to 50 seconds later, by the same rules as after a crash (never when a change may have been made).

Relevant files:

- [`server/utils/ws-state.ts`](../../server/utils/ws-state.ts)
- [`server/api/websocket.ts`](../../server/api/websocket.ts)
- [`app/pages/chat.vue`](../../app/pages/chat.vue)

## 8. Frontend Rules

### Status

Do not trust `chat.status` alone for assistant progress.

The frontend may submit via the AI SDK transport, but the real assistant lifecycle is now detached and driven by persisted turn state.

### Realtime Merge

Client merge logic must:

- accept realtime text deltas
- merge persisted upserts
- avoid regressing terminal turn states back to active states
- avoid duplicate assistant drafts
- recover cleanly from a full room reload

### Typing Indicator

Typing state should disappear when:

- no active turn remains, and
- the temporary post-submit waiting gap has been cleared

### Scroll

Scrolling should react to:

- new user messages
- assistant text deltas
- tool-call/result updates
- typing-indicator appearance/disappearance

Do not key scroll behavior only off message count. Someone who scrolled up is reading: only their own next message, or scrolling back down, resumes following.

### Failed Turns

A turn can fail before it has an answer. `showFailedTurns` gives every such turn a row with the reason and a retry button, so do not filter the list after it by content.

## 9. In-App Runner Rules

Interactive chat execution now happens in the app process, not Trigger.dev.

When modifying the runner:

- maintain atomic queue claim behavior
- keep bounded concurrency
- preserve stale-turn recovery
- avoid request-coupled execution assumptions

Relevant files:

- [`server/utils/chat/turn-runner.ts`](../../server/utils/chat/turn-runner.ts)
- [`server/plugins/chat-turn-runner.ts`](../../server/plugins/chat-turn-runner.ts)

## 10. When You Change Chat

If you touch chat logic, check these areas explicitly:

1. submit path
2. turn creation / dedupe
3. runner claim / execution
4. websocket event delivery
5. polling fallback
6. tool idempotency
7. history reconstruction
8. typing/scroll UX
9. retry/resume flow

If you only check one layer, you will miss regressions.

## 11. Files to Read First

Backend:

- [`server/api/chat/messages.post.ts`](../../server/api/chat/messages.post.ts)
- [`server/utils/chat/turn-executor.ts`](../../server/utils/chat/turn-executor.ts)
- [`server/utils/chat/history.ts`](../../server/utils/chat/history.ts)
- [`server/utils/ai-history.ts`](../../server/utils/ai-history.ts)
- [`server/utils/chat/tool-execution.ts`](../../server/utils/chat/tool-execution.ts)
- [`server/utils/services/chatTurnService.ts`](../../server/utils/services/chatTurnService.ts)
- [`server/utils/ws-state.ts`](../../server/utils/ws-state.ts)

Frontend:

- [`app/pages/chat.vue`](../../app/pages/chat.vue)
- [`app/components/chat/ChatMessageList.vue`](../../app/components/chat/ChatMessageList.vue)
- [`app/components/chat/ChatMessageContent.vue`](../../app/components/chat/ChatMessageContent.vue)

## 12. Documentation References

The legacy docs and migration notes still contain useful background, but they describe older phases of the system. Treat them as historical context, not as the current architecture contract.
