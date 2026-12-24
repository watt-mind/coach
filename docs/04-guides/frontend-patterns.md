# Frontend Patterns

## Design of the Member Area

Every page behind the sign-in uses this one set. `tests/unit/app/member-area-styles.test.ts` fails when a template leaves it. Signed-out pages follow [Public Pages](#public-pages); admin pages have their own look.

### Where the values live

| What                                                       | File                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Colours, font, corners, shadows, the deep green menu       | `app/assets/css/main.css`                                                           |
| Look of cards, buttons, badges, notices, page padding      | `app/app.config.ts`                                                                 |
| Colours of data in scripts (`chartColors`, `chartAlpha()`) | `app/utils/chart-colors.ts`                                                         |
| Grid, axis and tooltip colours of charts                   | `useTheme().colors`; `app/plugins/chartjs.client.ts` sets them as Chart.js defaults |
| Menu entries                                               | `app/utils/app-navigation.ts`                                                       |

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
- A page has one title. Add a line under it only when it tells the reader something, such as a date.
- Stored values without a translation go through `enumLabel()`: `IN_PROGRESS` becomes `In progress`.
- Dates go through `useFormat()`, which follows the interface language.

### Order of a page

- The answer comes first: what to do today, how the workout went, how recovered the athlete is. State it in words with its number ("Fitness 51, down 2 in 90 days"), then show the evidence.
- Everything after that goes into `<UiFold title summary>`. The summary holds the result, so that it can be read without opening. `open="desktop"` opens it where there is room; the content is built on first opening.
- A number that appears twice on a page, such as a headline and the end of its chart, comes from one source.
- Plain words and sentence case. Explain a method or a formula behind an info button, not in the page.
- Phones have a tab bar (`LayoutBottomNav`) with the five main entries. Pages that need the whole height, such as the chat, hide it through `hasBottomNav` in `app/layouts/default.vue`.

### Surfaces

- The page is tinted (`bg-canvas`), cards on it are `bg-default` with `rounded-xl border border-default`. No shadow, no gradient, no see-through surface such as `bg-default/80`: the tint would show.
- One level of cards. Group content inside a card with space, a heading or a `border-default` line. A quiet area inside a card is `bg-muted` with `rounded-lg` and no border. Only things you can pick or drag are boxes of their own.
- The same card on phones and on large screens. `UDashboardPanel` brings the page padding; pages add none.
- Summary numbers use `<UiStatCard>`, with `flat` inside a card.

### Colour

- Green (`primary`) is for the main action, the selected item and links. One solid button per area; other buttons are `color="neutral" variant="outline"` or `ghost`.
- `success`, `warning` and `error` say good, watch out and bad. Numbers and icons without such a meaning stay `text-highlighted` and `text-muted`.
- Data (charts, zones, sports) uses `data-*` classes such as `bg-data-blue`, or `chartColors.blue` in scripts. Fills under lines use `chartAlpha('blue', 0.22)`.
- Zones have one set of colours, `ZONE_COLORS` in `app/utils/zone-colors.ts`.
- Dark mode uses dark green surfaces, one step lighter per level: `canvas`, `default`, `muted`, `elevated`.
- Never write a fixed palette step (`text-gray-500`, `bg-blue-100`) or a hex or rgba value in a page or component.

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
- **Dialogs** (`UModal`, `USlideover`, `UDrawer`) always have a `title`. When the content draws its own heading, pass the title anyway.
- **Charts** describe themselves: `app/plugins/chartjs.client.ts` writes type, range, latest, lowest and highest value of each line into the canvas' `aria-label`. Give the chart component an `aria-label` only to say more. A drawing made of divs gets `role="img"` and an `aria-label`.
- **Colour** never carries a meaning alone: add a word, a sign or an icon with a name.
- **Contrast.** Text needs 4.5:1. Use the text colours of the theme as they are, never `opacity-*` or `text-*/70` on text.
- **Hints.** What a `UTooltip` says must be reachable without a mouse: wrap a button or link, or give the wrapped element `tabindex="0"`. In a dense list, say it in an `sr-only` text instead.
- **Changes on the page** that nobody asked for with a click, such as a finished analysis or an answer in the chat, go in an element with `aria-live="polite"`. Toasts do this already.

## Nuxt UI Modals

When implementing modals using Nuxt UI (`<UModal>`), follow these best practices to ensure consistent behavior and visibility.

### Key Rules

1.  **Visibility Control:** ALWAYS use `v-model:open="isOpen"` instead of just `v-model="isOpen"`.
    - The `UModal` component in this project (likely v2+) expects the `open` prop.
    - Incorrect usage leads to the modal being always visible or never opening.

2.  **Content Structure:**
    - For standard modals (Header/Body/Footer), use the `#body` and `#footer` slots.
    - For **Full Custom Content** (e.g., replacing the default card style with your own `UCard`):
      - Wrap your content in `<template #content>`.
      - Inside `#content`, place your `UCard` or other container.
      - This ensures the modal shell renders correctly around your custom content.

3.  **Placement:**
    - Place `<UModal>` components at the **top level** of your page template or inside a root layout container.
    - Avoid nesting them deep inside other components that might constrain layout (e.g., `UDashboardPanel` body with `overflow: hidden`) unless you are sure `Teleport` handles it correctly.
    - Ideally, place them just inside the root `<div>` or `UDashboardPanel` (before `#body` or other slots).

### Example: Confirmation Modal

````vue
<template>
  <UDashboardPanel>
    <!-- Modal Placement: Top level within panel -->
    <UModal v-model:open="showModal">
      <template #content>
        <UCard>
          <template #header>
            <h3>Confirm Action</h3>
          </template>

          <div class="p-4">Are you sure?</div>

          <template #footer>
            <UButton @click="showModal = false">Cancel</UButton>
            <UButton color="red" @click="confirm">Yes</UButton>
          </template>
        </UCard>
      </template>
    </UModal>

    <template #body>
      <!-- Page Content -->
    </template>
  </UDashboardPanel>
</template>

<script setup>
  const showModal = ref(false)
</script>

## Mobile Spacing & Composition

### The "Double Padding" Issue
When nesting container components (e.g., placing a `UCard` inside a `UModal` or `UDashboardPanel`), default padding tokens can compound, significantly reducing usable screen width on mobile devices.

### Edge-to-Edge Pattern (Premium Dashboard)
To maximize usable space and provide a premium "app-like" feel on mobile, follow the **Edge-to-Edge** pattern for dashboard content.

1.  **Remove Outer Padding:** Set `p-0` on the main container for mobile, restoring it for desktop (`sm:p-6`).
2.  **Flatten Cards:** Cards should lose their rounding, shadows, and horizontal borders on small screens.

**Implementation Example:**
```vue
<template #body>
  <div class="max-w-5xl mx-auto w-full p-0 sm:p-6 space-y-4 sm:space-y-8">
    <!-- Edge-to-Edge Header/Card -->
    <div class="bg-default rounded-none sm:rounded-xl shadow-none sm:shadow p-4 sm:p-6 border-x-0 sm:border-x border-y border-default">
      Content here
    </div>

    <!-- Nuxt UI Card Override -->
    <UCard :ui="{ root: 'rounded-none sm:rounded-xl shadow-none sm:shadow' }">
       Standard card content
    </UCard>
  </div>
</template>
```

### Best Practices

1.  **Context-Aware Padding:**
    - If a component is intended to be nested, verify its mobile padding.
    - Use `ui` prop overrides to reduce padding in nested contexts.

    ```vue
    <UCard :ui="{ body: 'p-0 sm:p-6' }">
    ```

2.  **Avoid Redundant Wrappers:**
    - Often a `UCard` inside a `UModal` is unnecessary. Use the Modal's built-in structure (`#header`, `#body`, `#footer`) instead of wrapping everything in a Card.

3.  **Flat Variants:**
    - For lists of items (like "Questions" in a modal), use standard `div` elements with specific styling rather than heavy `UCard` components if they don't need the full card shell (shadow, ring, heavy padding).

---

## Icons

- **One set:** Phosphor in its bold weight, `i-ph-<name>-bold`. The filled weight (`-fill`) means "active", as in the menu, or a rating star that is set. Don't add icons from Lucide, Tabler or Heroicons. Those packages stay installed only because stored notifications can still name them.
- **Sports:** use `<UiSportIcon :type="workout.type" />`, sizes `xs` to `lg`. It draws the figure, the color and the indoor or trail badge. Where a component needs a plain icon name, call `getWorkoutIcon(type)` from `~/utils/activity-types`. Don't write another sport-to-icon function and don't put a colored stripe next to the tile.
- **One meaning each:** `sparkle` only for AI, `lightning` only for power in watts, `circle-notch` (spinning) for loading, `arrows-clockwise` for reload and sync, `fork-knife` for meals.
- **Leave it out** when the label already says it. An icon has to help somebody find or recognize something.

---

## Forms & Inputs

Follow these standards to create consistent, high-density, and user-friendly forms across the application.

### Form Structure

1.  **Logical Sections:** Group related fields using a consistent section header pattern.
    - Use an icon, a title (`text-sm font-semibold`), and a subtle bottom border.
    - Add descriptive text to `UFormField` to explain complex metrics.

    ```vue
    <section class="space-y-4">
      <div class="flex items-center gap-2 mb-4 border-b border-default pb-2">
        <UIcon name="i-ph-sliders-horizontal-bold" class="w-4 h-4 text-primary" />
        <h4 class="text-sm font-semibold text-highlighted">
          Section Title
        </h4>
      </div>
      <!-- Fields here -->
    </section>
    ```

2.  **Grid Layouts:** Use `grid grid-cols-1 md:grid-cols-2 gap-6` for technical metrics to keep forms compact on desktop while remaining accessible on mobile.

3.  **Scroll Management:** For complex modals with many fields, set a `max-height` (e.g., `max-h-[70vh]`) and `overflow-y-auto` on the form container to ensure action buttons in the footer remain visible.

### Input Standards

1.  **Inline Units:** Numerical fields MUST show their units using the `#trailing` slot of `UInput`.
    - Format: `text-xs font-medium text-muted`.
    - Examples: `h`, `m`, `s`, `km`, `m`, `TSS`, `kcal`.

    ```vue
    <UInput v-model.number="value" type="number">
      <template #trailing>
        <span class="text-xs font-medium text-muted">km</span>
      </template>
    </UInput>
    ```

2.  **Uniform Dimensions:** For related side-by-side inputs (like Duration hours/minutes/seconds), use identical fixed widths (e.g., `class="w-24"`) to maintain visual alignment.

3.  **Smart Estimation:** When a value can be derived from other fields (e.g., Estimating Calories from Duration), provide an "Estimate" button in the `#trailing` slot.
    - Style: `variant="link" size="xs" class="text-xs"`.

4.  **Description Field:** Always place the large-form text area (`UTextarea`) at the bottom of its section or the form to provide maximum vertical expansion space.

### Validation Patterns

1.  **Zod Integration:** Use `UForm` with a Zod schema.
2.  **Explicit Type Casting:** Use `.number` modifier on `v-model` for numeric fields to ensure the form state matches the database schema.
3.  **Loading States:** Action buttons MUST use the `:loading` prop during API submissions.
```

```
````
