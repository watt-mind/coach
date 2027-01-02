# Email Communication System

The Coach Watts Email Communication System is a centralized, compliant, and branded platform for lifecycle, product, and transactional notifications. It leverages Nuxt 3, Trigger.dev v3, and Resend for efficient and reliable delivery.

## Key Features

- **Branded Templates**: Vue templates in `app/emails` with one shared design for light and dark mode, in all ten languages of the app (see [Templates](#templates)).
- **Automated Dispatch (Default)**: Outbound emails are automatically dispatched via Resend after being rendered and recorded in the database.
- **Optional Approval Gate**: Manual review can be re-enabled globally by setting `DISABLE_EMAILS=true` in the environment. In this mode, emails are held in `QUEUED` status for manual approval in the `/admin/emails` dashboard.
- **User Preference Center**: Granular opt-in/opt-out controls in user settings (Training Insights, Product, Marketing, etc.).
- **Automated Triggers**: Seamless integration with system events like signup, subscription updates, and AI workout analysis.
- **Automatic Training Recommendations**: Daily coaching briefs sent based on user-configurable schedules and automated sync events.
- **Secure Unsubscribe**: One-click, unauthenticated unsubscribe flow using cryptographic HMAC-signed tokens.

## Architecture

1.  **Triggering**: A domain event or manual CLI command triggers the `send-email` background task.
2.  **Orchestration**: The `send-email` task:
    - Verifies user preferences and suppression status.
    - Generates a secure cryptographic unsubscribe token.
    - Calls an internal Nuxt API (`/api/internal/render-email`) to render the Vue template to HTML.
    - **UTM Injection**: Automatically constructs a standard `utmQuery` string based on the registry's `utmCampaign` and `utmMedium` metadata and injects it into the template's props.
3.  **Queuing**: The delivery record is saved to the `EmailDelivery` table with a `QUEUED` status.
4.  **Dispatch**: Unless `DISABLE_EMAILS=true` is set, the system automatically transitions the status to `SENDING` and dispatches the email via Resend API.
5.  **Admin Review (Optional)**: If automatic dispatch is disabled, admins preview the rendered HTML and metadata in the dashboard and click "Send Now" to manually trigger sending.
6.  **Webhook Ingestion**: Resend webhooks notify the system of delivery, open, and click events, which are processed by the `ResendService` in the background worker.

## Templates

Each file directly in `app/emails` is one email. The shared parts are in `app/emails/email` and are available in every template without an import, named after their folder: `email/Button.vue` is `<EmailButton>`.

- `EmailLayout` is the frame with header and footer. `kind="account"` marks a service message and `kind="invite"` an invitation; both leave out the unsubscribe link.
- `EmailTitle`, `EmailText`, `EmailPanel`, `EmailList`, `EmailFacts` and `EmailStats` hold the content. `EmailButton` adds the UTM parameters to its link; pass `content` for `utm_content`.

**Texts** come from `server/utils/email-locales/{language}.json`, English included, and reach the template as `copy`. Add a new text in all ten languages; a test renders every email in each one. The daily recommendation has its texts in `server/utils/daily-recommendation-i18n.ts`. Subjects that contain a value are in `app/i18n/{language}/email-subjects.json`; every other email uses its heading as the subject.

**Mail apps support little HTML and CSS**, so:

- Write styles inline, lay out columns with tables, and use PNG images (no SVG, flexbox or gradients).
- Colors are values from `shared/colors/tokens.json`; a test checks this. The dark mode is a set of `cw-` classes in `EmailLayout`, so an element with a color needs the matching class.
- Templates run in a sandbox without browser or Node globals such as `URL`. A `!` (non-null assertion) inside a template expression breaks the rendering.

## Campaigns & Automated Flows

### 1. Onboarding (Transactional)

- **Welcome**: Sent immediately upon signup as a required TRANSACTIONAL account creation notice (`preferenceKey: null`).
- **Onboarding Drip Sequence**: Managed via `schedule-onboarding-drip` background task:
  - **Day 2 Integration Check**: Evaluates user integration state; sent only if no training platforms are connected.
  - **Day 7 First Week Review**: Check-in on trial progress and fitness dashboard trends.

### 2. Training Guidance (Engagement)

- **After a workout**: One email per workout. Both templates show the same report, which `server/utils/workout-email-report.ts` works out from the numbers alone: a headline, the figures next to the usual ones of the athlete, a chart with the time in zones, planned against done, the efforts, the last four weeks and what comes next. No AI writes any of it, and a part without data is left out. Sessions are only compared with the same kind of sport (an e-bike ride or a trail run is its own kind), values that no body reaches are dropped, and a sensor counts only if it recorded at least half of the session.
  - `WorkoutAnalysisReady`: after the automatic analysis, if "Auto-analyze Workouts" is enabled. Its button leads to the analysis in the app.
  - `WorkoutReceived`: for everyone else, five minutes after the workout arrived (`trigger/queue-workout-email.ts`), when its recording, its plan and its records are stored.
  - Texts: `WorkoutReport` in `server/utils/email-locales`. Made-up examples: `tests/unit/fixtures/workout-email-examples.ts`.
- **Daily Recommendation**: `daily-recommendation-email-cron` runs every 15 minutes and serves athletes on their selected days, from 15 minutes before to 59 minutes after their preferred local time. It needs a workout or a wellness entry with measured values (weight and resting heart rate don't count) in the last 7 days. A completed recommendation of the day is emailed; without one, the job starts one if "Auto-analyze Readiness" is enabled (at most once a day) and the email follows when it is done. Advice is not emailed when an illness or injury was entered or removed, or a race or today's session that it was made for changed since; the job renews it instead, within the daily limit of renewals. A recommendation that a sync generates within 59 minutes of the preferred time is emailed too. The idempotency key `daily-recommendation:{userId}:{day}` keeps it at one email a day.

### 3. Subscription (Transactional)

- **Subscription Started**: Confirmation of upgrade.
- **Payment Failed**: Critical account notice when a billing invoice payment fails.
- **Payment Succeeded**: Renewal receipt when a recurring subscription payment succeeds.
- **Subscription Canceled**: Notice when a subscription is canceled or entitlement expires.

### 4. Marketing & Announcements (Marketing)

- **Marketing Broadcasts**: Sent via `POST /api/admin/email-deliveries/broadcast`. Enforces opt-in verification (`marketing: true`, `globalUnsubscribe: false`), suppression check, and includes standard HMAC unsubscribe footers. Uses `MarketingBroadcast` template.
- **Product news**: `ProductNews`, in all ten languages, to everyone who had an account on 31 December 2026 and has not switched off product updates. Sent in batches with `pnpm cw:cli email product-news` inside the app container: without options it only counts, `--test-user <id>` sends one to that account, `--send --limit <n>` sends the next batch. Athletes with a delivered email come first, the most recently active before the others. It comes from no-reply@coachwatts.com, and answers go to support. Nobody gets it twice, and it refuses to go on after a spam complaint or when 2% of the emails bounced.

## Compliance & Security

### Cryptographic Unsubscribe Tokens

The footer of every optional email has two links: one to the communication settings, and a unique, expiring link that unsubscribes from all optional email as soon as it is opened:
`https://coachwatts.com/unsubscribe?token=BASE64URL_PAYLOAD.HMAC_SIGNATURE`

- **Generation**: `server/utils/unsubscribe-token.ts` signs a payload (`sub`, `purpose`, `iat`, `exp`, `nonce`) with `INTERNAL_API_TOKEN`.
- **Verification**: The `/unsubscribe` page verifies the signature to ensure only the account owner can use the link.
- **Mail apps**: Optional emails carry the `List-Unsubscribe` headers (RFC 8058), so Gmail or Apple Mail can show their own unsubscribe button. It posts to `/api/auth/unsubscribe?token=…`.
- **Suppression**: Unsubscribing via the token adds the user to the `EmailSuppression` table (manual reason) and updates their global preference.
- **Unclear unsubscribes**: Until version 0.5.37 the footer link to the email settings unsubscribed people as soon as it was opened. Today asks everyone unsubscribed before then once whether their emails should be on or off (`EmailsOffNotice.vue`, `/api/profile/email-notice`). Nothing changes until they answer. "Keep them off" renews `updatedAt` of the suppression, which ends the question. The daily email stays off unless it was chosen after the unsubscribe. The link in older emails still unsubscribes; people who open it after that release only see the confirmation on the page.

## User Settings

Users can manage their experience in **Settings > Profile > Communication**:

- **Daily Training Recommendation**: Toggle days (Mon-Sun) and preferred time.
- **Workout Analysis**: Opt-in/out of individual session feedback.
- **Plan Updates**: Notification of coaching adjustments.
- **Global Unsubscribe**: Instantly opt-out of all optional communication.

### Preference Key to Template Mapping

| Preference Key     | Setting Channel               | Active Templates / Senders                                                         | Audience & Default Opt-In |
| :----------------- | :---------------------------- | :--------------------------------------------------------------------------------- | :------------------------ |
| `dailyCoach`       | Daily Training Recommendation | `DailyRecommendation`                                                              | ENGAGEMENT (Opt-in)       |
| `workoutAnalysis`  | Workout Analysis              | `WorkoutAnalysisReady`, `WorkoutReceived`                                          | ENGAGEMENT (Opt-in)       |
| `thresholdUpdates` | Threshold Updates             | `ThresholdUpdateDetected`                                                          | ENGAGEMENT (Opt-in)       |
| `retentionNudges`  | Trial reminder                | `TrialEndingSoon`                                                                  | ENGAGEMENT (Opt-in)       |
| `onboarding`       | Onboarding Sequence           | `Welcome`, `OnboardingDripDay2`, `OnboardingDripDay7`                              | ENGAGEMENT (Opt-in)       |
| `billing`          | Subscription & Billing        | `PaymentFailed`, `PaymentSucceeded`, `SubscriptionCanceled`, `SubscriptionStarted` | TRANSACTIONAL (Required)  |
| `planUpdates`      | Plan Updates                  | _(Sender in development)_                                                          | ENGAGEMENT (Opt-in)       |
| `productUpdates`   | Product Updates               | `ProductNews` (`cw:cli email product-news`)                                        | MARKETING (Opt-in)        |
| `marketing`        | Marketing & News              | Broadcast emails (`/api/admin/email-deliveries/broadcast`)                         | ENGAGEMENT (Opt-out)      |

## Developer CLI Commands

- `pnpm cw:cli email queue-welcome <userId>`: Test the welcome sequence.
- `pnpm cw:cli email send-workout-received-test --workout-id <id> --to <email> [--lang de]`: Send yourself the email about a stored workout.
- `pnpm cw:cli email queue-daily-coach <userId>`: Test daily recommendation briefs.
- `pnpm cw:cli email queue-subscription <userId>`: Test subscription confirmation.

## Tracking Conventions (UTM)

- `utm_source=coachwatts_email` for all email links.
- `utm_medium` by audience:
  - `transactional` for account and billing lifecycle mail.
  - `engagement` for coaching and analysis mail.
  - `lifecycle` for onboarding sequences.
- `utm_campaign` from the template registry, snake_case:
  - `welcome_onboarding`
  - `workout_received`
  - `workout_analysis_ready`
  - `daily_recommendation`
  - `subscription_started`
- `utm_content` for CTA-level attribution (for example `cta_connect_apps`, `cta_view_analysis`).

**Implementation Note**: Tracking is centralized in the `send-email` task orchestrator. Templates pass the provided `utmQuery` prop to `EmailButton`, ensuring all outbound communication follows these conventions without hardcoded strings.
