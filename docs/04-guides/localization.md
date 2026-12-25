# Localization Guide

This document explains how internationalization (i18n) and localization are implemented in Coach Watts using JSON files in the repository, the **Tolgee** library and **Nuxt UI**.

## 1. Core Technologies

- **`app/i18n/`**: The translations themselves. These files are the only source; no translation service is involved.
- **[@tolgee/vue](https://tolgee.io/docs/web/using_with_vue/installation)**: The open source library that shows the texts and formats plurals and numbers.
- **[Nuxt UI Locales](https://ui.nuxt.com/getting-started/i18n)**: Used for standardizing locale names and integrating with Nuxt UI components like `ULocaleSelect`.

## 2. Project Structure

Translations are stored as JSON files in `app/i18n/`, organized by language and namespace:

```text
app/i18n/
├── en/                # English (source of truth)
│   ├── common.json    # Shared strings (nav, footer, CTA)
│   ├── hero.json      # Landing page hero section
│   └── ...
├── hu/                # Hungarian
│   ├── common.json
│   └── ...
└── de/                # German
    ├── common.json
    └── ...
```

Each filename is the **namespace**. One namespace per page or feature area.

## 3. Configuration

### Tolgee Plugin (`app/plugins/tolgee.ts`)

The Tolgee instance is initialized in a Nuxt plugin. It handles:

1. **Static Data**: Every language (including English) is loaded lazily as its own chunk (`app/locale-messages/`), before the first render. At build time, `coach-i18n-fallback` in `nuxt.config.ts` merges any missing English keys or English-only namespaces (`admin-stats`) into each non-English locale chunk, so each visitor downloads only their own language.
2. **Language Detection**: Using `@tolgee/web`'s `LanguageDetector` and `LanguageStorage`.
3. **English Fallback**: Missing translations are filled from English at build time — see [§6](#6-missing-translations-and-the-english-fallback).

> **Critical**: Every **English** namespace JSON file must be listed in `I18N_NAMESPACES` (`app/locale-messages/namespaces.ts`). Files of all languages are picked up via `import.meta.glob` and merged with English fallbacks at build time ([§6](#6-missing-translations-and-the-english-fallback)).

### Adding a New Language

To add a new language (e.g., French - `fr`):

1. Create `app/i18n/fr/` and add the necessary JSON files (copy from `en/` as a base).
2. Add `app/locale-messages/fr.ts` (copy another language) and its line in `app/locale-messages/index.ts`.
3. In `app/components/LanguageSwitcher.vue`: import the locale from `@nuxt/ui/locale` and add it to the `locales` array.

### Language Addresses of Public Pages

The pages in `LOCALIZED_PUBLIC_PATHS` (`shared/public-locale.ts`) have one address per language, so search engines can list each version: English at the bare path (`/pricing`), the others with a prefix (`/de/pricing`). `nuxt.config.ts` adds the prefixed routes. To give another page its own addresses, add its path to that list; the routes, the canonical and `hreflang` links (`usePublicPageHead`) and the sitemap follow.

- Link to these pages with `useLocalePath()`, for example `localePath('/pricing')`, so that visitors keep their language.
- The address decides the language, before the cookie and the browser's setting.
- Only add a page whose content is translated.

## 4. Translating a Page or Component

Follow these steps every time you add i18n to a new page or component.

### Step 1 — Create the English JSON

Create `app/i18n/en/{namespace}.json` with all translatable strings as flat keys:

```json
{
  "header_title": "Simple pricing",
  "header_description": "Start free and upgrade when you need more.",
  "cta_button": "Start Your Journey"
}
```

Key naming convention: `section_element` (flat, underscored). No nesting. Match the pattern used in `pricing.json`, `goals.json`, etc.

### Step 2 — Update the Vue file

```vue
<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('namespace') // matches the JSON filename
</script>

<template>
  <h1>{{ t('header_title') }}</h1>
</template>
```

### Step 3 — Register the namespace

Add the namespace name to `I18N_NAMESPACES` in `app/locale-messages/namespaces.ts`.

Files of all languages are discovered automatically and merged with English fallbacks at build time.

### Step 4 — Translate

Add `app/i18n/{language}/{namespace}.json` with the same keys for every other language.
Use the terms and the form of address in [translation-terms.md](./translation-terms.md).

### Step 5 — Check

```bash
cw:cli translations check          # namespaces registered in the plugin
cw:cli translations list-missing   # keys used in code but not in English
cw:cli translations untranslated   # English keys without a translation
```

## 5. Using `t()` in Script vs Template

`t` from `useTranslate` is a `ComputedRef<Function>`. Vue auto-unwraps it in templates but **not** in `<script setup>`.

| Context                | Syntax                                                 |
| ---------------------- | ------------------------------------------------------ |
| Template               | `{{ t('key') }}`                                       |
| `computed()` in script | `t.value('key')`                                       |
| `useHead()`            | `useHead(computed(() => ({ title: t.value('key') })))` |
| Dynamic data arrays    | `computed(() => [{ label: t.value('key') }])`          |

Stores, route middleware and composables that run outside a component's setup use `useAppTranslate` instead. Its `t` is a plain function:

```ts
const { t } = useAppTranslate('dashboard')
toast.add({ title: t('store_save_failed') })
```

## 6. Missing Translations and the English Fallback

### The rule

**`app/plugins/tolgee.ts` sets `fallbackLanguage: 'en'`. Rely on it. New code writes plain `t('key')` and does not need a per-call English default.**

### Why it exists

Tolgee renders the **raw key** when a key is absent from the active locale's data — a Hungarian visitor literally sees `upload_title` instead of "Manual Ingestion". This is not an edge case: `en` is the source of truth, so **every newly-added English key is a raw-key defect in every other locale until it is translated**. Whole namespaces are affected too — a namespace registered for `en` but not yet for `hu` renders every one of its keys raw.

`fallbackLanguage: 'en'` fixes the whole app in one place: a lookup that misses in the active locale resolves against `en` instead of falling through to the identifier. A locale that _does_ have the key still wins — the fallback only fills gaps (CW-524).

### Per-call `defaultValue` — legacy, kept deliberately

Tolgee also supports a per-call English default:

```vue
{{ t('upload_title', 'Manual Ingestion') }}
```

CW-11 and CW-106 shipped roughly 240 of these across `reports.vue`, `workouts/upload.vue` and the coaching pages, as a workaround **before** the fallback existed. They are now redundant but harmless — the two mechanisms do not conflict, and the per-call default is simply never reached once the `en` record resolves.

**They were intentionally left in place.** Stripping ~240 call sites is a large, risky diff across many page files for zero user-visible gain. Do not remove them opportunistically as drive-by cleanup; if a page is being substantially rewritten anyway, dropping them there is fine.

So, when you encounter them:

| Situation                                 | What to do                                      |
| ----------------------------------------- | ----------------------------------------------- |
| Writing new code                          | `t('key')` — no default, the fallback covers it |
| Editing a line that already has a default | Leave it, or drop the default; both are correct |
| Tempted to bulk-remove the existing ~240  | Don't — separate ticket, not a drive-by         |

### `tr(key, fallback)` wrappers

Some older code calls `tr('key', 'English text')`, from `useResolvedTranslate` or one of the `use…I18n` composables. It shows the second argument only when the key exists in no language, not even in `en`. `tests/unit/app/i18n-keys.test.ts` rejects such keys, so the argument is not shown in practice: change the text in `en/*.json`. New code writes `t('key')`.

### Verifying

The English fallback hides a missing translation on the page, and typecheck and lint do not see it. List what each language lacks:

```bash
pnpm cw:cli translations untranslated
```

It counts per namespace and also reports empty texts: `""` renders as blank, not as English. `admin-stats` is left out because admin pages stay in English. The command only reports; it does not fail CI.

To check that no raw key shows on a page, load it under `?lang=hu`:

```bash
bin/worktree-dev.sh
curl -sL "http://localhost:<port>/activities?lang=hu" | grep -o 'controls_view_calendar'
```

## 7. Best Practices

1. **One namespace per page/feature** — keep JSON files small and focused. Use `common.json` only for shared elements (nav, footer).
2. **Flat keys** — use `section_element` format (e.g., `header_title`, `cta_button`). Match the convention in `pricing.json` and `goals.json`. Dotted nesting is supported but only used in `common.json` and `support.json` for historical reasons.
3. **Always register in the plugin** — an English namespace missing in `tolgee.ts` renders as raw keys in every locale, because the English fallback has nothing to resolve against. Files of other languages need no registration.
4. **Change all languages together** — when you add, rename or delete a key, do it in every language file.
5. **English is the source of truth** — always provide an English value for every key. Other languages fall back to English if untranslated, via `fallbackLanguage: 'en'` in the plugin ([§6](#6-missing-translations-and-the-english-fallback)). Write plain `t('key')`; a per-call English default is not needed.
6. **Proper nouns don't need translation** — names like "Sarah Jenkins" can stay as literals in computed arrays.
7. **Apostrophes** — messages are ICU messages, where a straight `'` directly before `{`, `}`, `<` or `>` starts a quoted part and drops characters. Write HTML attributes with double quotes (`class=\"...\"`), and use `’` or `''` before a placeholder or tag. `tests/unit/app/i18n-messages.test.ts` checks this, and that all languages have the same keys.
8. **Admin pages exclusion** — pages and components under `/admin/` (e.g., `app/pages/admin/**`) are intended for internal use only and **do not need to be translated**. They should remain in English.
