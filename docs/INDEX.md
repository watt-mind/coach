# Documentation Index

Add new documents here, in the folder that fits. Task lists, audit reports and plans for finished work belong in Linear, not in this folder.

## Architecture

- [System Overview](./01-architecture/system-overview.md): stack, folders, data flow, Garmin push-first policy
- [Background Jobs](./01-architecture/background-jobs.md): the worker, queues, limits, adding a task
- [Realtime Message Bus](./01-architecture/realtime-message-bus.md): live updates across app instances
- [Task Dependency System](./01-architecture/task-dependency-system.md): order of the full sync
- [Chat Memory System](./01-architecture/chat-memory-system.md)
- [Messaging Integrations](./01-architecture/messaging-integrations.md): Telegram and other channels

The data model is [`prisma/schema.prisma`](../prisma/schema.prisma).

## Features

- [Chat Overview](./02-features/chat/overview.md) and [Chat Memory Tools](./02-features/chat-memory-tools.md)
- [AI Feedback](./02-features/ai-feedback.md)
- [Goal-Driven Training](./02-features/goal-driven-training.md) and [Goals](./02-features/goals/overview.md)
- [Nutrition System](./02-features/nutrition.md) and [Fueling Logic](./02-features/nutrition/fueling-logic.md)
- [Scoring System](./02-features/analytics/scoring-system.md)
- [Training Stress Metrics](./02-features/analytics/training-stress-metrics.md)
- [Advanced Analytics](./02-features/analytics/advanced-analytics.md)
- [Performance Page](./02-features/analytics/performance-page.md)
- [Reporting System](./02-features/analytics/reporting-system.md)
- [Workout Type Awareness](./02-features/analytics/workout-type-awareness.md)
- [Workout Deduplication](./02-features/data-management/workout-deduplication.md) and [Manual Deduplication](./02-features/data-management/manual-deduplication.md)
- [Email System](./02-features/email-communication.md)
- [System Messages](./02-features/system-messages.md)
- [OAuth 2.0 Identity Provider](./02-features/oauth-provider.md)

## Integrations

- Strava: [Overview](./03-integrations/strava/overview.md), [HR Streams](./03-integrations/strava/hr-stream-ingestion.md), [Limitations](./03-integrations/strava/limitations.md)
- WHOOP: [Overview](./03-integrations/whoop/overview.md), [AI Integration](./03-integrations/whoop/ai-integration.md)
- Garmin: [Training API Checklist](./03-integrations/garmin/training-api-checklist.md)
- Intervals.icu: [Profile Data](./03-integrations/intervals/profile-data.md)
- Fitbit: [Overview](./03-integrations/fitbit/overview.md)
- Yazio: [Overview](./03-integrations/yazio/overview.md)
- Not built yet: [Suunto, COROS and Hammerhead](./03-integrations/pending/README.md)

## Guides

Working in the repository:

- [Issue Management](./04-guides/issue-management.md)
- [Typechecking](./04-guides/typechecking.md)
- [E2E Testing](./04-guides/e2e-testing.md) and [E2E Gaps](./04-guides/e2e-gap-analysis-and-roadmap.md)
- [CLI Reference](./04-guides/cli-reference.md)
- [Deployment](./04-guides/deployment.md)
- [Release notes and changelog](./04-guides/release-notes.md)

Writing code:

- [Frontend Patterns](./04-guides/frontend-patterns.md)
- [Chat Development](./04-guides/chat-development.md) and [Chatroom Debugging](./04-guides/chatroom-debugging.md)
- [Timezone Handling](./04-guides/timezone-handling.md)
- [Localization](./04-guides/localization.md) and [Translation Terms](./04-guides/translation-terms.md)
- [Background Task Monitoring](./04-guides/background-task-monitoring.md)
- [LLM Quotas and Limits](./04-guides/llm-quotas-and-limits.md)
- [Analytics Tracking](./04-guides/analytics-tracking.md)
- [Expo Push](./04-guides/expo-push.md)

Operations:

- [Support](./04-guides/support.md)
- [Data Management](./04-guides/data-management.md)
- [Partner Campaigns](./04-guides/partner-campaigns.md)
- [Subscription Operations](./06-plans/subscription-operations.md)

## Developer API

- [Overview](./developer/README.md), [Authentication](./developer/authentication.md), [Scopes](./developer/scopes.md)
- [Sync Data](./developer/sync-data.md)
- [MCP Server](./developer/mcp-server.md)
- [Sign in with Apple](./developer/sign-in-with-apple.md)

## Plans

Designs that are not built, or only partly:

- [Pricing and Entitlements](./06-plans/pricing-and-entitlements.md)
- [New-User Onboarding](./06-plans/new-user-onboarding-conversion-plan.md)
- [Nutrition Recommendation and Planning](./06-plans/nutrition-recommendation-and-planning.md)
- [Long-Horizon Athlete Profile](./06-plans/long-horizon-athlete-profile.md)
- [Strength Exercise Catalog](./06-plans/strength-exercise-catalog-integration.md)
- [Mobile Companion App](./06-plans/mobile-companion-app.md)
