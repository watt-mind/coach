Everything that reached coachwatts.com between v0.5.25 (July) and 24 December 2026.

### What you will notice

- **Fitness and fatigue numbers shift a little.** They now move forward once per day, rest days included. Older workouts keep their old values until they are recalculated.
- **New plans start closer to what you do today.** The first weeks are limited by your recent training, and the volume grows from there.
- **Meals and recipes respect your diet.** They are checked against your allergies and diet settings. This lowers the risk but is no guarantee, so please still check the ingredients.
- **Telegram messages count toward your plan's chat limit,** like messages in the app.

### New

- A guided setup for new athletes
- Strength workouts from Liftosaur, and strength loads suggested from your own history
- Public pages for events
- Food search, and fueling plans that handle several workouts a day
- A read-only nutrition summary of your athletes, for coaches
- More pages and emails in your own language

### Fixed

- Training load, zones and best efforts are more accurate, also when a recording has gaps
- FIT files import and export more reliably
- Dates and goals stay on the right day in every time zone
- Your corrections to weight, sleep and other wellness data stay when a connected app syncs again
- Many fixes in planning, chat, nutrition tracking and syncing with connected apps

### For developers

- An app registered from 1 January 2027 on has to request `offline_access` to get a refresh token. Older apps keep working as before.
- Endpoints that name no scope, such as analytics, no longer accept tokens of third-party apps.
- Releases switch over without downtime, and every release is checked before visitors get it.
- Most packages are up to date, including Nuxt, TypeScript 6, BullMQ 6 and Stripe 23.

**All changes:** https://github.com/watt-mind/coach/compare/v0.5.25...v0.5.26
