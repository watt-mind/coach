# Permission Scopes

When requesting authorization, you must specify which scopes your application needs.

## Available Scopes

| Scope                 | Description                            | Resource Access               |
| :-------------------- | :------------------------------------- | :---------------------------- |
| `profile:read`        | **Default.** Read public profile info. | Name, Email, Avatar, FTP      |
| `profile:write`       | Update profile settings.               | Update weight, FTP            |
| `workout:read`        | Read workout history.                  | List workouts, get details    |
| `workout:write`       | Manage workouts.                       | Upload, edit, delete workouts |
| `health:read`         | Read sensitive health metrics.         | HRV, Sleep, Recovery scores   |
| `health:write`        | Log health metrics.                    | Log HRV, sleep, weight        |
| `nutrition:read`      | Read nutrition logs.                   | Daily calories, macros        |
| `nutrition:write`     | Log nutrition data.                    | Log calories, carbs, protein  |
| `chat:read`           | Read Coach chat.                       | Rooms, messages, turn state   |
| `chat:write`          | Send Coach chat messages.              | Post messages, resume/retry   |
| `goal:read`           | Read goals and calendar events.        | Goals list, events            |
| `goal:write`          | Create and update goals.               | Goal lite capture             |
| `plan:read`           | Read training plans / planned workouts | Plans, planned workouts       |
| `plan:write`          | Create and activate training plans     | Plan initialize / activate    |
| `availability:read`   | Read weekly training availability      | Availability schedule         |
| `availability:write`  | Update weekly training availability    | Plan lite availability        |
| `recommendation:read` | Read activity recommendations          | Today recommendation          |
| `offline_access`      | Long-lived access.                     | Returns a `refresh_token`     |

Two endpoints need more than the read scope of what they work with. `POST /api/share/generate` and `POST /api/share/stop` need the read and the write scope of the resource, because a share link opens it to anyone. `POST /api/recommendations/{id}/accept` needs `recommendation:read` and `workout:write`, because it changes the calendar.

`GET /api/oauth/userinfo` returns `email` only when the token has `profile:read`. Apps created before 2026-12-25 still receive it without that scope for now; request `profile:read` if you need the email, because this exception will be removed.

## Live events (WebSocket)

An app can receive live events over `/api/websocket`. Get a short-lived token from `GET /api/websocket-token` and send `{ "type": "authenticate", "token": "..." }` within 30 seconds. The socket carries the scopes your access token had at that moment. Each event needs the read scope of the REST endpoint that returns the same data:

| Event `type`                                               | Contains                                                  | Required scope   |
| :--------------------------------------------------------- | :-------------------------------------------------------- | :--------------- |
| `chat_*`, except `chat_memory_event`                       | Coach chat messages, text deltas, turn state              | `chat:read`      |
| `chat_memory_event`                                        | Memories that Coach saved, changed or forgot              | Not sent to apps |
| `notification_new`                                         | Title, text and link of a new notification                | `profile:read`   |
| `notification_read`                                        | ID of the notification marked as read, or that all were   | `profile:read`   |
| `domain_event` with `entityType` `workout`                 | Workout ID, reason (such as `created`), time              | `workout:read`   |
| `domain_event` with `entityType` `planned_workout`         | Planned workout ID, reason, time                          | `workout:read`   |
| `domain_event` with `entityType` `calendar_note` or `bulk` | Changes to calendar notes, or to several calendar entries | Not sent to apps |
| `run_update`                                               | Background task name, status, tags, output or error       | Not sent to apps |
| `account_deactivated`                                      | Nothing else; the server closes the socket afterwards     | None             |
| `access_reset`                                             | Nothing else; the server closes the socket afterwards     | None             |
| `app_access_revoked`                                       | Your app's ID; the server closes the socket afterwards    | None             |
| `welcome`, `authenticated`, `pong`, `error`                | Connection state and answers to your own messages         | None             |

Events that are not in this table are not sent to apps. To follow work that your app started, such as an analysis, read the resource again until its status changes.

Sending `chat_message` needs `chat:write`. The answers to it, `chat_message_saved` and `chat_turn_queued`, need no further scope.

When a user revokes your app, its open sockets for that user are closed. A socket that has no access any more answers `authenticate` or `chat_message` with the error code `ACCESS_REVOKED`.

## MCP scopes

These scopes are used by the remote MCP server at `/mcp` (see [mcp-server.md](./mcp-server.md)):

| Scope                   | Description                                           |
| :---------------------- | :---------------------------------------------------- |
| `planning:read`         | Read planned workouts, availability, and current plan |
| `planning:write`        | Create and modify planned workouts                    |
| `analysis:read`         | Training load analysis and forecasts                  |
| `memory:read`           | List stored AI memories                               |
| `memory:write`          | Create, update, or forget memories                    |
| `recommendations:read`  | Read recommendations                                  |
| `recommendations:write` | Accept or dismiss recommendations                     |
| `ai:generate`           | Reserved for future async/AI tools                    |

MCP also reuses the profile, workout, health, and nutrition scopes above.

## Best Practices

- **Least Privilege:** Only request scopes you actually need.
- **Incremental Auth:** You can request additional scopes later if the user attempts a specific action.
