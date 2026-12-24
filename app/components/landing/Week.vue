<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    MOVED_FROM,
    SESSIONS,
    sessionMinutes,
    sessionTss,
    WEEKS,
    weekTss,
    type SessionKey
  } from '~/utils/landing-example'

  const props = defineProps<{ session: SessionKey }>()
  const { t } = useTranslate('landing')

  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
  const TODAY = 3
  const changed = computed(() => props.session !== 'full')
  const total = computed(() => weekTss(props.session))

  const days = computed(() =>
    WEEKS[props.session].map((key, i) => {
      const steps = key && SESSIONS[key]
      const from = MOVED_FROM[props.session][i]
      const names: Record<string, string> = {
        threshold: 'week_threshold',
        endurance: 'week_endurance',
        long: 'week_long'
      }
      return {
        name: t.value(`day_${DAYS[i]}`),
        isToday: i === TODAY,
        steps,
        from,
        title: key ? t.value(names[key] ?? `session_${key}`) : null,
        load: steps
          ? `${sessionMinutes(steps)} ${t.value('minutes')} · ${sessionTss(steps)} TSS`
          : null,
        note:
          i === TODAY && changed.value
            ? t.value('week_instead')
            : from === undefined
              ? null
              : t.value('week_moved', { day: t.value(`day_${DAYS[from]}`) })
      }
    })
  )

  // Once the week comes into view, the moved sessions slide from their old day to the new one.
  const list = useTemplateRef<HTMLElement>('list')
  let observer: IntersectionObserver | undefined

  function watchWeek() {
    observer?.disconnect()
    if (!changed.value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry!.isIntersecting) return
        observer?.disconnect()
        slide()
      },
      { threshold: 0.55 }
    )
    if (list.value) observer.observe(list.value)
  }

  function slide() {
    const boxes = [...(list.value?.querySelectorAll<HTMLElement>('.profile') ?? [])]
    days.value.forEach(({ from }, i) => {
      const bars = boxes[i]?.querySelector('.moving')
      if (from === undefined || !bars) return
      const target = bars.getBoundingClientRect()
      const origin = boxes[from]!.getBoundingClientRect()
      const offset = `${origin.left - target.left}px, ${origin.bottom - target.bottom}px`
      bars.animate([{ transform: `translate(${offset})` }, { transform: 'none' }], {
        duration: 1000,
        delay: 400,
        easing: 'cubic-bezier(.6, 0, .2, 1)',
        fill: 'backwards'
      })
    })
  }

  onMounted(watchWeek)
  watch(
    () => props.session,
    () => void nextTick(watchWeek)
  )
  onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <section class="public-section">
    <div class="public-wrap">
      <div class="landing-split wide-first items-end">
        <div>
          <h2 class="landing-heading">{{ t(`week_title_${session}`) }}</h2>
          <p class="public-lead mt-4.5 max-w-[44ch]">
            {{ changed ? t('week_text_changed') : t('week_text_planned', { total }) }}
          </p>
        </div>
        <div v-if="changed" class="chat">
          <p class="question">{{ t(`week_ask_${session}`) }}</p>
          <p class="reply">{{ t(`week_reply_${session}`, { total }) }}</p>
        </div>
      </div>

      <ol ref="list" class="week">
        <li v-for="day in days" :key="day.name" :class="{ moved: day.from !== undefined }">
          <div class="day">
            {{ day.name }}<em v-if="day.isToday">{{ t('today') }}</em>
          </div>
          <div class="profile">
            <LandingSessionBars
              v-if="day.steps"
              class="moving"
              :steps="day.steps"
              :planned="day.isToday && changed ? SESSIONS.full : undefined"
              compact
            />
          </div>
          <div class="text">
            <template v-if="day.steps">
              <b>{{ day.title }}</b>
              <small>{{ day.load }}</small>
              <small v-if="day.note">{{ day.note }}</small>
            </template>
            <small v-else>{{ t('week_rest') }}</small>
          </div>
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
  .chat {
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 17px;
    line-height: 1.45;
  }
  .chat p {
    max-width: 92%;
    padding: 13px 18px;
    border-radius: 16px;
  }
  .question {
    align-self: flex-end;
    color: white;
    background: var(--color-green-700);
    border-bottom-right-radius: 4px !important;
  }
  .reply {
    align-self: flex-start;
    background: var(--ui-bg);
    border-bottom-left-radius: 4px !important;
  }
  .week {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    margin-top: clamp(40px, 5vw, 72px);
    border-top: 2px solid var(--ui-text-highlighted);
  }
  li {
    position: relative;
    display: grid;
    grid-template-rows: 28px 200px auto;
    align-content: start;
    padding: 14px 10px 0 0;
  }
  .moved {
    z-index: 1;
  }
  .day {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 17px;
    font-weight: 650;
    color: var(--ui-text-highlighted);
  }
  .day em {
    font-style: normal;
    color: var(--ui-primary);
  }
  .text {
    padding-top: 10px;
    font-size: 15.5px;
    line-height: 1.35;
    border-top: 1px solid var(--ui-border-accented);
  }
  .text b {
    display: block;
    font-weight: 600;
    color: var(--ui-text-highlighted);
  }
  .text small {
    display: block;
    margin-top: 3px;
    font-size: 14.5px;
    font-variant-numeric: tabular-nums;
    color: var(--ui-text-muted);
  }
  @media (max-width: 899px) {
    .week {
      grid-template-columns: minmax(0, 1fr);
    }
    li {
      grid-template-rows: auto;
      grid-template-columns: 52px minmax(0, 1fr) 116px;
      gap: 12px;
      align-items: center;
      min-height: 66px;
      padding: 12px 0;
      border-bottom: 1px solid var(--ui-border-accented);
    }
    .day {
      display: block;
      font-size: 16px;
    }
    .day em {
      display: block;
      font-size: 13.5px;
    }
    .text {
      grid-row: 1;
      grid-column: 2;
      padding: 0;
      border: 0;
    }
    .profile {
      grid-row: 1;
      grid-column: 3;
      height: 48px;
    }
  }
</style>
