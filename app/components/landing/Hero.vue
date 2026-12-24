<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    chosenSession,
    MORNINGS,
    SESSIONS,
    sessionMinutes,
    sessionTss,
    type Choice,
    type Morning
  } from '~/utils/landing-example'

  const morning = defineModel<Morning>('morning', { required: true })
  const choice = defineModel<Choice>('choice', { required: true })

  const { t } = useTranslate('landing')

  const session = computed(() => chosenSession(morning.value, choice.value))
  const isPlanned = computed(() => session.value === 'full')
  const name = computed(() => t.value(`session_${session.value}`))
  const watts = computed(() => `${session.value === 'easy' ? 160 : 288} ${t.value('watts')}`)

  const suggestion = computed(() =>
    session.value === 'easy'
      ? `${name.value}, 60 ${t.value('minutes')}, ${watts.value}`
      : `${name.value}, ${watts.value}`
  )
  const answer = computed(() => {
    const steps = SESSIONS[session.value]
    const text = `${name.value}, ${sessionMinutes(steps)} ${t.value('minutes')}, ${sessionTss(steps)} TSS`
    return t.value(choice.value === 'kept' ? 'kept' : 'accepted', { session: text })
  })

  /** Labels on the bars: every effort, or once in the middle of an easy ride. */
  const label = (index: number) => {
    if (session.value === 'easy') return index === 3 ? `33 ${t.value('minutes')}` : null
    return SESSIONS[session.value][index]!.zone === 5 ? `3 ${t.value('minutes')}` : null
  }

  // The header leaves out its own "Start free" until this one has been scrolled away.
  const startScrolledAway = useState('public-start-scrolled-away', () => false)
  const start = useTemplateRef<HTMLElement>('start')
  let observer: IntersectionObserver | undefined

  onMounted(() => {
    observer = new IntersectionObserver(([entry]) => {
      startScrolledAway.value = !entry!.isIntersecting && entry!.boundingClientRect.top < 0
    })
    observer.observe(start.value!)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    startScrolledAway.value = false
  })

  const actions = useTemplateRef<HTMLElement>('actions')
  async function choose(next: Choice) {
    choice.value = next
    await nextTick()
    actions.value?.querySelector('button')?.focus()
  }
</script>

<template>
  <section class="hero brand-surface bg-default">
    <div class="public-wrap content">
      <h1>{{ t('hero_title') }}</h1>

      <div class="pitch">
        <p class="pitch-text">{{ t('hero_text') }}</p>
        <div ref="start" class="start">
          <UButton to="/join" class="start-button">{{ t('start_free') }}</UButton>
          <p class="terms">{{ t('trial_terms') }}<br />{{ t('works_with_short') }}</p>
        </div>
      </div>

      <div class="verdict">
        <p id="landing-example" class="example">{{ t('example_label') }}</p>
        <fieldset class="mornings" aria-labelledby="landing-example">
          <label v-for="option in MORNINGS" :key="option">
            <input
              v-model="morning"
              type="radio"
              name="landing-morning"
              :value="option"
              @change="choice = null"
            />
            <span>{{ t(`morning_${option}`) }}</span>
          </label>
        </fieldset>
        <div class="answer" aria-live="polite">
          <p class="answer-title">{{ t(`verdict_${morning}`) }}</p>
          <p class="answer-reason">{{ t(`reason_${morning}`) }}</p>
          <LandingMorningSignals :morning="morning" class="signals" />
        </div>
        <div ref="actions" class="actions">
          <p v-if="morning === 'fresh'">{{ t('nothing_to_change') }}</p>
          <template v-else-if="choice">
            <p role="status">{{ answer }}</p>
            <button type="button" @click="() => void choose(null)">{{ t('undo') }}</button>
          </template>
          <template v-else>
            <button type="button" class="main" @click="() => void choose('accepted')">
              {{ t('accept') }}
            </button>
            <button type="button" @click="() => void choose('kept')">{{ t('keep') }}</button>
          </template>
        </div>
      </div>

      <div class="chart" :class="{ decided: choice }">
        <div class="legend">
          <span v-if="!isPlanned" class="planned"
            ><i />{{ t('planned') }}: {{ t('session_full') }}</span
          >
          <span
            ><i :style="{ background: `var(--zone-${session === 'easy' ? 2 : 5})` }" />{{
              choice || isPlanned ? t('today') : t('suggested')
            }}: {{ suggestion }}</span
          >
        </div>
        <div class="bars">
          <LandingSessionBars
            :steps="SESSIONS[session]"
            :planned="SESSIONS.full"
            starts-as-planned
          />
          <div class="labels" aria-hidden="true">
            <div
              v-for="(step, i) in SESSIONS[session]"
              :key="i"
              :style="{ flexGrow: step.minutes }"
            >
              <b v-if="label(i)" :style="{ bottom: `${(step.power / 1.15) * 100}%` }"
                >{{ watts }}<small>{{ label(i) }}</small></b
              >
            </div>
          </div>
        </div>
        <div class="axis" aria-hidden="true">
          <span>0</span><span>15</span><span>30</span><span>45</span
          ><span>60 {{ t('minutes') }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
  .hero {
    overflow: hidden;
  }
  .content {
    display: grid;
    grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
    column-gap: clamp(32px, 6vw, 104px);
    padding-top: clamp(20px, 2.6vw, 44px);
  }
  h1 {
    grid-column: 1 / -1;
    max-width: 13ch;
    font-size: clamp(45px, min(7.9vw, 13.2vh), 130px);
    font-weight: 700;
    line-height: 0.96;
    letter-spacing: -0.052em;
    text-wrap: balance;
    color: var(--ui-text-highlighted);
  }
  /* Languages with longer words get a smaller, wider title. */
  h1:is(:lang(de), :lang(es), :lang(fr), :lang(it), :lang(nl), :lang(ru)) {
    max-width: 17ch;
    font-size: clamp(38px, min(6.2vw, 10.8vh), 96px);
  }
  h1:lang(ru) {
    letter-spacing: -0.04em;
  }
  h1:lang(hu) {
    max-width: 15ch;
  }
  h1:is(:lang(ja), :lang(zh)) {
    max-width: none;
    font-size: clamp(38px, 6.4vw, 96px);
    line-height: 1.2;
    letter-spacing: -0.02em;
  }
  .pitch,
  .verdict {
    margin-top: clamp(18px, 2vw, 34px);
  }
  .pitch-text {
    max-width: 42ch;
    font-size: clamp(17px, 1.35vw, 20px);
    line-height: 1.5;
    color: var(--ui-text-toned);
  }
  .start {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 20px;
    align-items: center;
    margin-top: 24px;
  }
  .start-button {
    justify-content: center;
    min-height: 56px;
    padding-inline: 30px;
    font-size: 18px;
    font-weight: 650;
    border-radius: 12px;
  }
  .terms,
  .example {
    font-size: 15px;
    line-height: 1.5;
    color: var(--ui-text-muted);
  }
  .verdict {
    display: flex;
    flex-direction: column;
  }
  .mornings {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 28px;
    min-width: 0;
  }
  .mornings label {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 44px;
    font-weight: 550;
    color: var(--ui-text-muted);
    cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .mornings label:hover {
    color: var(--ui-text-highlighted);
  }
  .mornings label:has(:checked) {
    color: var(--ui-text-highlighted);
    border-color: var(--ui-primary);
  }
  .mornings label:has(:focus-visible) {
    border-radius: 6px;
    outline: 3px solid var(--ui-primary);
    outline-offset: 3px;
  }
  .mornings input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
    opacity: 0;
  }
  .answer {
    margin-top: 16px;
  }
  .answer-title {
    font-size: clamp(32px, 3.5vw, 54px);
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.04em;
    text-wrap: balance;
    color: var(--ui-primary);
  }
  .answer-title:is(:lang(ja), :lang(zh)) {
    letter-spacing: -0.02em;
  }
  .answer-reason {
    max-width: 58ch;
    margin-top: 10px;
    font-size: 17px;
    line-height: 1.5;
    text-wrap: pretty;
    color: var(--ui-text);
  }
  .signals {
    margin-top: 14px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    align-items: center;
    min-height: 44px;
    margin-top: 16px;
    font-size: 16px;
  }
  .actions button {
    min-height: 44px;
    padding: 8px 18px;
    font-weight: 600;
    color: var(--ui-text-highlighted);
    border: 1.5px solid #6f9a84;
    border-radius: 10px;
  }
  .actions button:hover {
    border-color: white;
  }
  .actions .main {
    color: #06301d;
    background: white;
    border-color: white;
  }
  .actions .main:hover {
    background: #dff3e8;
  }
  button:focus-visible {
    outline: 3px solid var(--ui-primary);
    outline-offset: 3px;
  }
  .chart {
    grid-column: 1 / -1;
    margin: clamp(18px, 1.8vw, 28px) calc(50% - 50vw) 0;
  }
  .legend {
    display: flex;
    gap: 8px 30px;
    max-width: 1440px;
    padding: 0 var(--public-gutter) 12px;
    margin-inline: auto;
    font-size: 15px;
    color: var(--ui-text-toned);
  }
  .legend span {
    display: flex;
    align-items: center;
  }
  .legend i {
    flex: none;
    width: 18px;
    height: 14px;
    margin-right: 9px;
  }
  .planned i {
    background: color-mix(in srgb, var(--zone-5) 36%, transparent);
    border: 2px solid var(--zone-5);
    border-bottom: 0;
  }
  .bars {
    position: relative;
    height: clamp(200px, 31vh, 380px);
  }
  .decided :deep(.ghost) {
    opacity: 0.35;
  }
  .decided .planned {
    opacity: 0.7;
  }
  .labels {
    position: absolute;
    inset: 0;
    display: flex;
    gap: 4px;
    pointer-events: none;
  }
  .labels div {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
  }
  .labels b {
    position: absolute;
    left: 10px;
    padding-top: 7px;
    font-size: clamp(12px, 1.1vw, 16px);
    font-weight: 700;
    line-height: 1.25;
    color: #1c0300;
    white-space: nowrap;
    transform: translateY(100%);
  }
  .labels small {
    display: block;
    font-size: 0.92em;
    font-weight: 600;
  }
  .axis {
    position: relative;
    height: 38px;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    color: var(--ui-text-toned);
    background: var(--public-deeper);
  }
  .axis span {
    position: absolute;
    top: 8px;
  }
  .axis span:nth-child(1) {
    left: 12px;
  }
  .axis span:nth-child(2) {
    left: 25%;
  }
  .axis span:nth-child(3) {
    left: 50%;
  }
  .axis span:nth-child(4) {
    left: 75%;
  }
  .axis span:nth-child(5) {
    right: 12px;
  }

  /* On phones the example comes before the button, and the chart before the answer. */
  @media (max-width: 899px) {
    .content {
      display: flex;
      flex-direction: column;
      padding-top: 8px;
    }
    .pitch,
    .verdict,
    .answer {
      display: contents;
    }
    .pitch-text {
      order: 1;
      margin-top: 12px;
      line-height: 1.42;
    }
    .example {
      order: 2;
      margin-top: 12px;
    }
    .mornings {
      display: grid;
      grid-template-columns: repeat(3, auto);
      gap: 0 10px;
      justify-content: space-between;
      order: 3;
    }
    .mornings label {
      font-size: 16px;
      line-height: 1.2;
    }
    .chart {
      order: 4;
      margin: 8px calc(var(--public-gutter) * -1) 0;
    }
    .legend {
      flex-direction: column;
      gap: 2px;
      padding-bottom: 10px;
      font-size: 14.5px;
    }
    .bars {
      height: 112px;
    }
    .labels,
    .signals {
      display: none;
    }
    .axis {
      height: 28px;
      font-size: 13px;
    }
    .axis span {
      top: 4px;
    }
    .answer-title {
      order: 5;
      margin-top: 10px;
      font-size: 33px;
    }
    .answer-reason {
      order: 6;
      margin-top: 6px;
      font-size: 16.5px;
      line-height: 1.42;
    }
    .actions {
      order: 7;
      margin-top: 12px;
    }
    .actions button {
      flex: 1 1 140px;
      min-height: 48px;
    }
    .actions p {
      flex: 1 1 100%;
    }
    .start {
      order: 8;
      margin: 14px 0 30px;
    }
    .start-button {
      width: 100%;
    }
    .terms {
      width: 100%;
      text-align: center;
    }
  }
</style>
