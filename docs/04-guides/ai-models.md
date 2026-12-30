# AI models

Which model answers is a setting, not code. Admins choose it on `/admin/llm/settings`, per analysis level (`flash`, `pro`, `experimental`) and, with an override, per operation. A change reaches every server within a minute, so the way back from a model is the same page.

## Providers

| Model id   | Runs on      | Keys                                                         |
| ---------- | ------------ | ------------------------------------------------------------ |
| `gemini-*` | Google       | `GEMINI_API_KEY`                                             |
| `gpt-*`    | Azure OpenAI | `AZURE_RESOURCE_NAME`, `AZURE_API_KEY` on the web and worker |

An Azure deployment has the name of its model. `createModelProvider()` in `server/utils/ai-models.ts` gives the model for an id, and `buildModelProviderOptions()` writes the thinking level in the form its provider expects. `minimal` means no thinking on a GPT model.

New code asks `getLlmOperationSettings()` for the model. The small jobs around the chat (routing, memories, summaries, meal photos) ask `getSmallJobModelId()`, which follows the `flash` level.

## Rules for athletes' data on Azure

The privacy policy depends on these:

- The resource is in the EU and the deployment type is DataZone, not Global.
- Every request carries `store: false`. `ai-models.ts` sets it for all callers.
- Data goes to Azure only when the athlete's permission covers it. `aiConsentVersion` `1` is the text of the mobile app that names only Google, so these athletes stay on Gemini, whatever the settings say. The same goes for an athlete who took the permission back. So does a call without a user id.

Voice input and read aloud always use Gemini. So does a meal photo or a chat with a file that GPT models can't read, such as a video or a HEIC photo.

When a call has to stay on Gemini, it uses the model of the family chosen for the level: 3.1 Flash-Lite for Flash, 3 Flash for Pro.

## Compare models

`scripts/coach-check/run.ts` lets made-up athletes ask the real model and writes the answers to a file:

```bash
npx tsx scripts/coach-check/run.ts --model gpt-6-luna --thinking low --out luna-low.json
```

Read the answers against the `expect` lines before a model goes live, and look for invented numbers.
