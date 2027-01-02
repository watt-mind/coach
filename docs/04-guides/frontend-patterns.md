# Frontend Patterns

The design guidelines of the web app, for signed-in and public pages. A change to a screen follows them; a change to a rule is made here in the same pull request.

## Design of the Member Area

Every page behind the sign-in uses this one set. `tests/unit/app/member-area-styles.test.ts` fails when a template leaves it. Public pages share its text, surface, colour and icon rules; what differs is under [Public Pages](#public-pages). Admin pages follow the same rules, but their texts are in English only and they may show stored values and ids.

### Where the values live

| What                                                       | File                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Every colour, for light and dark mode and the green menu   | `shared/colors/tokens.json`, then `pnpm colors`                                      |
| Font, corners, shadows                                     | `app/assets/css/main.css`                                                            |
| Look of cards, buttons, badges, notices, page padding      | `app/app.config.ts`                                                                  |
| Colours of data in scripts (`chartColors`, `chartAlpha()`) | `app/utils/chart-colors.ts`, which reads the tokens                                  |
| Grid, axis and tooltip colours of charts                   | `useTheme().colors`; `app/utils/vue-chartjs-entry.ts` sets them as Chart.js defaults |
| Menu entries                                               | `app/utils/app-navigation.ts`                                                        |

Change a value there, not in a page.

### Text

| Role                   | Classes                                                   |
| ---------------------- | --------------------------------------------------------- |
| Page title (`h1`)      | `text-2xl font-semibold tracking-tight text-highlighted`  |
| Section title (`h2`)   | `text-lg font-semibold text-highlighted`                  |
| Card title (`h3`)      | `text-base font-semibold text-highlighted`                |
| Title in a card (`h4`) | `text-sm font-semibold text-highlighted`                  |
| Label above a value    | `text-xs font-medium text-muted`                          |
| Number in a card       | `text-2xl font-semibold tabular-nums`, at most `text-3xl` |
| Dense tables, calendar | `text-2xs` (12px), the smallest size                      |

- Three weights: 400, `font-medium`, `font-semibold`. No `uppercase`, wide `tracking-*`, `italic`.
- The title stands in the body, at the top left of the content, on every page that a menu leads to and on reading pages. It stands in the bar at the top only where the page is a tool that needs the whole height (calendar, map, chat, chart builder, plan architect) or a short step with a way back (connecting a service).
- Pages with a row of tabs (settings, profile) show the name of the open tab as their title and don't center their content, so that the title stays where it is from tab to tab.
- A title starts at the same edge as the cards below it, also on phones: no `px-1` of its own.
- A page that a list or another page opens has `<UiBackButton to="/reports" label="…">` in the bar at the top. `history` returns to the page the reader came from, `icon-only` is for pages with their title in the bar.
- A page has one title. Add a line under it only when it tells the reader something, such as a date.
- Stored values without a translation go through `enumLabel()`: `IN_PROGRESS` becomes `In progress`.
- Dates go through `useFormat()`, which follows the interface language. Numbers with decimals or thousands go through `formatNumber(value, digits)`: 7.8 in English, 7,8 in German. `toFixed()` is for charts, styles and requests only.
- A unit has a space before it: `48 g`, `2.1 L`, `7.8 h`, `320 kcal`. Only `%` in English and `°` stand close.
- A change is named by what it means, not by its direction: `useTrend` says "Better" when resting heart rate falls.
- Jobs, states and ids of the system never show. `backgroundTaskLabel()` names what a job does, `backgroundTaskStatusKey()` its state.

### Order of a page

- The answer comes first: what to do today, how the workout went, how recovered the athlete is. State it in words with its number ("Fitness 51, down 2 in 90 days"), then show the evidence.
- Everything after that goes into `<UiFold title summary>`. The summary holds the result, so that it can be read without opening. `open="desktop"` opens it where there is room; the content is built on first opening.
- A number that appears twice on a page, such as a headline and the end of its chart, comes from one source.
- Plain words and sentence case. Explain a method or a formula behind an info button, not in the page.
- Below 1024 px, where the side menu is folded away, phones and tablets have a tab bar (`LayoutBottomNav`) with the five main entries. The round chat button (`AiQuickCapture`) only shows from 1280 px, where it does not cover the cards. Pages that need the whole height, such as the chat, hide it through `hasBottomNav` in `app/layouts/default.vue`. The "Viewing as" bar of coaches (`app-view-as`) gets its own room there through `--view-as-bar` in `app/assets/css/main.css`, so it does not cover a text box or the end of a page. Do the same for anything else that floats at the bottom of every page.

### Surfaces

- The page is slightly tinted (`bg-canvas`), cards on it are `bg-default` with `rounded-xl border border-default`. No shadow, no gradient, no see-through surface such as `bg-default/80`: the tint would show.
- One level of cards. Group content inside a card with space, a heading or a `border-default` line. A quiet area inside a card is `bg-muted` with `rounded-lg` and no border. Only things you can pick or drag are boxes of their own.
- The same card on phones and on large screens. `UDashboardPanel` brings the page padding; pages add none.
- Summary numbers use `<UiStatCard>`, with `flat` inside a card.
- One scroller per page. `overflow-x-hidden` makes a second one that cuts the page off at the bottom, so use `overflow-x-clip`.

### Colour

- Green (`primary`) is for the main action, the selected item and links. One solid button per area; other buttons are `color="neutral" variant="outline"` or `ghost`. Weight, text size and corners of a button come from the theme: choose a `size`, add no `font-*`, `text-*` or `rounded-*` (a round button with only an icon may use `rounded-full`).
- `success`, `warning` and `error` say good, watch out and bad. Numbers and icons without such a meaning stay `text-highlighted` and `text-muted`.
- Data (charts, zones) uses `data-*` classes such as `bg-data-blue`, or `chartColors.blue` in scripts. Fills under lines use `chartAlpha('blue', 0.22)`. An amber line uses `chartLineColor('amber')`, because amber is too pale for a thin line on white.
- Series whose names are only known at run time, such as AI models, get their colours from `createSeriesColors()`.
- Data has its own values in dark mode. `chartColors` and `ZONE_COLORS` follow the mode, so read them in a computed, a function or the template. A constant in `setup` keeps the colour it started with.
- Zones have one set of colours, `ZONE_COLORS` in `app/utils/zone-colors.ts`. Leave a small gap between neighbouring blocks and name the zone in text or a tooltip.
- The page is almost neutral and only hints at green. Dark mode is charcoal, one step lighter per level: `canvas`, `default`, `muted`, `elevated`.
- `text-dimmed` is not for `bg-accented`: use `text-muted` there.
- Fields have a stronger outline (`--ui-border-control`) than cards, because it shows where to type.
- To change a colour, edit `shared/colors/tokens.json` and run `pnpm colors`. `tests/unit/app/utils/color-tokens.test.ts` checks contrast, the distance between neighbouring zones (also for colour-blind readers) and that `tokens.css` is up to date. The mobile app has a copy of the file (`src/theme/tokens.json` in watts-mobile): change both.
- Never write a fixed palette step (`text-gray-500`, `bg-blue-100`) or a hex or rgba value in a page or component.

### The answer first

A screen that people open with a question starts with the answer to it, as a short sentence in `text-2xl font-semibold` (`sm:text-3xl` for the one of the page). What it rests on follows, and everything else comes below or behind a click.

- **Today** answers "what do I do, and am I ready for it?" in one card: the coach's decision or the workout on the left, the readiness (`ReadinessPanel`) with the check-in on the right. Food and the next days follow. A day without a planned workout offers at most three to add with one tap (`useQuickAdd()`), each with its reason; `server/utils/today-idea-rules.ts` picks them by fixed rules. Whoever should rest sees them only after "Train anyway", and a workout done without a plan is shown as today's.
- **A workout** answers "how did it go against the plan?" (`WorkoutVerdict`): the result in words, then at most four numbers, then what the coach says and what to do next time. `planResult()` in `app/utils/plan-vs-done.ts` gives the result before the coach has compared it; use it wherever a plan and its workout meet.
- **A number with something to compare it to** shows that below it, small and muted: `planned 1:15:00`, `target 257 W`, `usual 71`. Not in a second table, and without a colour, because more is not always better.
- **Only judge what is current.** A reading from another day is shown with its date and gets no verdict.
- A number stands once per screen. What the first card shows is left out further down.

## Public Pages

Signed-out pages use the colours, surfaces, icons and wording rules of the member area, in light and dark mode, with larger type. `tests/unit/app/public-pages.test.ts` fails when a template leaves the sizes below.

### Layouts

| Layout   | For                                              | Notes                                                                      |
| -------- | ------------------------------------------------ | -------------------------------------------------------------------------- |
| `public` | Landing, pricing, coaches, plans, legal, sign-in | Header, footer, language menu                                              |
| `share`  | Pages an athlete shared                          | Like `public`, with `SharePageHeader` on top and `SharePageCTA` at the end |
| `docs`   | Documentation                                    | Side menu, search, table of contents                                       |
| `simple` | One short task: unsubscribe, authorise an app    | Logo and one card of 480px                                                 |

### Sizes

The classes are in `app/assets/css/public.css`. Change a value there, not in a page.

| Role                                                    | Classes                                                  |
| ------------------------------------------------------- | -------------------------------------------------------- |
| Width and side margins of a page                        | `public-wrap`                                            |
| Space above and below a section                         | `public-section`                                         |
| Page title (the one `h1`)                               | `public-title`                                           |
| `h1` in a narrow card, beside the sign-in, in the docs  | `public-title-small`                                     |
| Section title (`h2`)                                    | `public-heading`                                         |
| Paragraph under a title                                 | `public-lead`                                            |
| Title inside a section or a text (`h2`, `h3`)           | `text-2xl font-semibold tracking-tight`                  |
| Title of a card                                         | `text-lg font-semibold`                                  |
| Button for what the page wants the visitor to do (48px) | `<UButton size="xl" class="public-action">`              |
| "Start free" on the landing page (56px)                 | `<UButton class="public-action-large">`                  |
| Button in a card, a filter or a form row (44px)         | `<UButton size="lg" class="min-h-11">`                   |
| Card                                                    | `rounded-xl border border-default bg-default p-4 sm:p-6` |
| Card with one form or one task                          | the same with `p-5 sm:p-8`                               |

### Order of a page

- A page opens with a dark green band (`<section class="brand-surface bg-default">`) that joins the header: title, one lead paragraph, at most two buttons. `.brand-surface` redefines the theme tokens, so ordinary classes work inside it.
- Below it, sections change between the tinted page (`bg-canvas`, for cards) and white (`bg-default`, for text and tables).
- One solid button per area; the second choice is `color="neutral" variant="outline"`.
- A page with its own "Start free" at the top sets `startInPage: true` in `definePageMeta`, and the header leaves out its button.
- Missing content uses `PublicPageMissing` or `SharePageState`, with a way on.

### Words

- The same action has the same name everywhere: "Start free" to sign up, "Sign in" to come back.
- Say only what the code backs. The limits on `/pricing` are tested against the server's quotas. No invented athletes, quotes or numbers of users; example data says that it is an example.
- Every text exists in all ten languages, see [localization](./localization.md).

## Accessibility

The goal is WCAG 2.2 AA. `tests/unit/app/accessibility.test.ts` checks the templates, `e2e/tests/accessibility.spec.ts` runs axe on the main pages.

- **Page frame.** The layout brings `<main id="main-content">` and the skip link. A page has one visible `h1`: the title in the body when the bar at the top hides its own (`:ui="{ title: 'hidden!' }"`), otherwise the title in the bar. Sections follow with `h2`, cards in them with `h3`; no level is skipped. The level says how the page is built, the classes how it looks, so change the tag and keep the classes.
- **Clickable things** are a `UButton`, `<button>` or `NuxtLink`. A box that can't be one, for example because it holds headings, gets `v-press` next to `@click` (`app/plugins/press.ts`): Tab, Enter and Space work and a screen reader calls it a button. A folding section adds `:aria-expanded`, a choice `:aria-pressed`.
- **A row or card that holds other buttons** must not be a button itself. Put a `NuxtLink` or `<button>` with the same target on its title. The click on the whole box may stay as a shortcut for the mouse; mark the box with `data-mouse-shortcut`, and stop the click of the inner link (`@click.stop`) when both would act.
- **Names.** Icon-only buttons, and fields without a visible `<label>` or `UFormField` label, get an `aria-label`. A placeholder is not a label. Use the text that is already next to the field when there is one, or a text of the `a11y` namespace.
- **Dialogs** (`UModal`, `USlideover`, `UDrawer`) always have a `title`.
- **Charts** describe themselves: `app/utils/vue-chartjs-entry.ts` writes type, range, latest, lowest and highest value of each line into the canvas' `aria-label`. Give the chart component an `aria-label` only to say more. A drawing made of divs gets `role="img"` and an `aria-label`.
- **Colour** never carries a meaning alone: add a word, a sign or an icon with a name.
- **Contrast.** Text needs 4.5:1. Use the text colours of the theme as they are, never `opacity-*` or `text-*/70` on text.
- **Hints.** What a `UTooltip` says must be reachable without a mouse: wrap a button or link, or give the wrapped element `tabindex="0"`. In a dense list, say it in an `sr-only` text instead.
- **Changes on the page** that nobody asked for with a click, such as a finished analysis or an answer in the chat, go in an element with `aria-live="polite"`. Toasts do this already.
- **Pages translated by the browser.** Chrome replaces texts with `<font>` elements while Vue still holds the old text nodes. `app/utils/translated-page.ts` keeps new elements from breaking such a page, so don't add `<font>` elements or `translate="no"` to whole areas.
- **Dragging** is never the only way. Give a draggable list `UiReorderButtons` (and `data-reorder-list` on the list), and a drag onto a target a button or menu entry that calls the same handler.

## Windows and Dialogs

Every dialog has the same frame, drawn by Nuxt UI. `tests/unit/app/member-area-styles.test.ts` lists the few that may draw their own.

```vue
<UModal v-model:open="open" :title="t('rename_title')" :description="t('rename_desc')">
  <template #body>
    <UFormField :label="t('rename_name')"><UInput v-model="name" /></UFormField>
  </template>
  <template #footer>
    <UButton color="neutral" variant="outline" @click="open = false">
      {{ $t({ key: 'common_cancel', ns: 'common' }) }}
    </UButton>
    <UButton :loading="saving" @click="save">{{ t('rename_save') }}</UButton>
  </template>
</UModal>
```

- `title` and `description` are props. The title, the X and the scrolling of the body come with the frame, so a dialog adds no heading, card, height or scroll area of its own. Don't use `#content`.
- `v-model:open`, not `v-model`.
- **Footer** only when there is something to commit: "Cancel" (`common_cancel`) on the left of the one solid button, whose text says what it does ("Delete workout", not "Yes"). A dialog that only shows something has no footer; the X closes it. If it needs a button for that, it says "Close" (`common_close`). Never "Exit" or "Dismiss".
- A destructive button is `color="error"`, and the text above it says what is lost and whether it can come back. No words in capitals.
- Explain a number in the order: the value, what it means for the athlete, how it is calculated.

## Choices, Tabs and Switches

- Views of the same content: `<UTabs :content="false">`. Not a row of buttons, and not a solid button for the chosen one.
- One value out of two to four: `URadioGroup` or tabs; out of more: `USelect`. On or off, effective at once: `USwitch`. On or off, saved with a form: `UCheckbox`.
- Every option has a label in the reader's language. Stored values such as `BASE` or `fit_file` never reach the page.

## Calendars and Lists

- A calendar shows the sessions. A day has the sport, duration, title and load of each workout, and its race or goal. Everything else about the day (recovery, nutrition, personal bests, notes, zones) is one click away in the opened day, `CalendarDayPanel`. An athlete can switch some of it on for the month in the calendar settings; a new extra is off by default (`app/utils/calendar-settings.ts`).
- Done is a filled sport icon on a quiet surface with a check, planned a light icon in an outline. Missed and skipped are written out. No legend: an entry that needs one is not clear enough.
- An extra row under a week, such as the energy strip, uses the columns of the calendar (`grid-cols-subgrid`) and is left out of weeks where it has nothing to say. It names the one number that differs between days, and says when that number is an estimate.
- Texts of an entry (duration, distance, load, status) come from `useCalendarActivity()`, in that order, on every screen size.
- A result stands next to what was planned: "1.2 / 8.3 h", or "Shorter than planned" with "planned 1h 15m" in muted text. Before anything is done, the plan is the number, not a zero. A week without training shows no numbers.
- A panel that opens a dialog stands before that dialog in the template, or the dialog opens underneath it.
- What can be dragged can also be done from a menu or a dialog.
- One list per kind of thing. Mine, favorites, public and past are tabs of that list, kept in the address (`?view=past`), not pages of their own. A card has the name, one line of facts and one button for the usual next step; everything else is in its menu.

## Icons

- **One set:** Phosphor in its bold weight, `i-ph-<name>-bold`. The filled weight (`-fill`) means "active", as in the menu, or a rating star that is set. Don't add icons from Lucide, Tabler or Heroicons. Those packages stay installed only because stored notifications can still name them.
- **Sports:** use `<UiSportIcon :type="workout.type" />`, sizes `xs` to `lg`. It draws the figure, the color and the indoor or trail badge. Where a component needs a plain icon name, call `getWorkoutIcon(type)` from `~/utils/activity-types`. Don't write another sport-to-icon function and don't put a colored stripe next to the tile.
- **One meaning each:** `sparkle` only for AI, `lightning` only for power in watts, `circle-notch` (spinning) for loading, `arrows-clockwise` for reload and sync, `fork-knife` for meals.
- **Leave it out** when the label already says it. An icon has to help somebody find or recognize something.

---

## Forms

- Every field sits in a `UFormField` with a label; a hint goes in its `description` or `help`. Fields are as wide as their column by themselves, so set a width only for a short value.
- Group fields with a heading (`text-sm font-semibold text-highlighted`) and space. Two columns from `sm` on (`grid gap-4 sm:grid-cols-2`), one on phones.
- A number shows its unit inside the field: `<template #trailing><span class="text-xs text-muted">km</span></template>`.
- Check with a Zod schema on `UForm`; use `v-model.number` for numbers. The button that saves has `:loading`.

## Empty, Loading and Failed

- **Empty:** one sentence on what will be here and one button that gets it there. No row of zeros and no chart without data. A page with nothing to show has one card with that sentence and at most two buttons, instead of its empty charts.
- **Loading:** `<UiPageSkeleton>` for a page, `USkeleton` in the shape of the content for a part of it; a spinning `circle-notch` only inside a button or a line.
- **Failed:** what did not work, in plain words, and a way to try again. Never the raw error, and never the text for an empty page.
- Too little data for a verdict is said as such, not shown as a warning.

### Loading Without Movement

A page appears once, complete. After that nothing moves, flickers or changes its value unless the athlete did something.

- Page data loads through `app/composables/usePageLoad.ts`, never through a plain `$fetch` in `onMounted`. `usePageData()` replaces `useFetch`; `usePageState()` with `usePageLoad()` is for a function that loads several things. The server draws the data into the page; inside the app a page waits up to 250 ms for its data and then opens with its skeleton; on return it shows what it had and loads again behind it.
- `usePageFetch()` in place of `$fetch` for these reads: on the server it has the visitor's session, all reads of a page share one second, and at most four run at once. A load that fails or comes too late on the server runs again in the browser, so rethrow with `if (import.meta.server) throw error` before showing an error or a toast. Read what the page can't do without first.
- `useBrowserLoad()` for content too large to send with the page, such as a recording.
- An empty text, a zero or "nothing here" only after the answer has arrived. Until then `loading` or `pending` is true. After a failure say so and offer to try again, never the empty text.
- A skeleton is as tall as what replaces it (`<UiRowsSkeleton>` for tables). What may arrive late has its space reserved, or stands where it moves nothing. Badges on buttons are `absolute`.
- `<ClientOnly>` only around a chart's canvas, inside a box of fixed height. Never around a page, a card or a button.
- Charts are drawn at once, without growing.
- The page is visible before the app runs. A click on a button in between is remembered and carried out once, unless a live part of the page already handled it (`app/utils/early-clicks.ts`), so nothing extra is needed.
- No link or button inside another link: the browser takes them apart and the page redraws. Let the link cover its section (`after:absolute after:inset-0`) and lift the inner one with `relative z-10`.
- Signed-in pages are sent with `private, no-store`, so the browser doesn't keep them: the `auth` middleware and `usePageFetch()` see to it.
- Notices the athlete can close use `useClosedNotice()`: the server knows it is closed, so it does not show for a moment on every visit.

## Services and Their Data

- Services are written as they write themselves: Garmin, Strava, Intervals.icu, WHOOP, ROUVY. `getWorkoutSourceLabel()` has the names.
- A logo stands on white with a `ring-1 ring-default`, beside the name. It is never faded or recoloured.
- A service that takes no new connections is left out of lists to choose from.
- Pages with Garmin data credit the device: `UiDataAttribution` or `UiGarminCredit`.
- Today credits Garmin and Strava on the right of the title, from `useDataCredits()`. Strava's "Powered by" logo is black on light and white on dark, never larger than our own logo, and kept apart from it.

## Drawings

Illustrations are SVG components without text to translate, drawn with theme tokens (`fill-(--ui-bg)`) and `chartColors`, so they follow light and dark mode. They are `aria-hidden`, and motion stops with `prefers-reduced-motion`. Example: `app/components/dashboard/OnboardingIllustration.vue`.

## Before You Open a Pull Request

1. Look at the page on a phone (390 px), a tablet (820 px) and a large screen, in light and dark mode.
2. Look at it with an empty account and in the longest language, usually German or Hungarian.
3. Compare it with a neighbouring page: same title, card, button and dialog.
4. A rule changed? Change it here in the same pull request, and in the test when a test can check it.
