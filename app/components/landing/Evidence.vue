<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    isOutOfRange,
    MORNING_VALUES,
    rangePosition,
    type Morning
  } from '~/utils/landing-example'

  const props = defineProps<{ morning: Morning }>()
  const { t } = useTranslate('landing')
  const sleepTime = useSleepTime()

  const signals = computed(() => {
    const [sleep, hrv, restingHr] = MORNING_VALUES[props.morning]
    return [
      { key: 'sleep', value: sleepTime(sleep) },
      { key: 'hrv', value: `${hrv} ms` },
      { key: 'resting_hr', value: `${restingHr} ${t.value('bpm')}` }
    ].map((signal, i) => ({
      ...signal,
      bad: isOutOfRange(props.morning, i),
      position: `${rangePosition(props.morning, i)}%`
    }))
  })
</script>

<template>
  <section id="how-it-works" class="public-section scroll-mt-16 bg-default">
    <div class="public-wrap landing-split">
      <div>
        <p class="mb-3 font-semibold text-primary">
          {{ t('day_thu') }} · {{ t(`morning_${morning}`) }}
        </p>
        <h2 class="landing-heading medium">{{ t(`why_title_${morning}`) }}</h2>
        <p class="public-lead mt-4.5 max-w-[44ch]">{{ t(`why_text_${morning}`) }}</p>
      </div>

      <div>
        <div class="scale text-[15px] text-muted" aria-hidden="true">
          <span>{{ t('range_worse') }}</span>
          <b class="text-center leading-tight font-semibold text-highlighted">{{
            t('range_label')
          }}</b>
          <span class="text-right">{{ t('range_better') }}</span>
        </div>
        <ul>
          <li v-for="signal in signals" :key="signal.key" :class="{ bad: signal.bad }">
            <b class="name">{{ t(`evidence_${signal.key}`) }}</b>
            <small>{{ t(`usual_${signal.key}`) }}</small>
            <span class="value">{{ signal.value }}</span>
            <div class="track" :style="{ '--x': signal.position }" aria-hidden="true">
              <div class="usual" />
              <div class="line" />
              <div class="distance" />
              <div class="dot" />
            </div>
          </li>
        </ul>
        <dl>
          <div :class="{ bad: morning === 'heavy' }">
            <dt>{{ t('checkin_label') }}</dt>
            <dd>{{ t(`checkin_${morning}`) }}</dd>
          </div>
          <div>
            <dt>{{ t('load_label') }}</dt>
            <dd>{{ t('load_text') }}</dd>
          </div>
        </dl>
      </div>
    </div>
  </section>
</template>

<style scoped>
  .scale {
    display: grid;
    grid-template-columns: 45% 30% 1fr;
    align-items: end;
    padding-bottom: 4px;
  }
  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0 12px;
    align-items: baseline;
    padding-top: 16px;
  }
  .name {
    font-size: 19px;
    font-weight: 600;
    color: var(--ui-text-highlighted);
  }
  small,
  dt {
    font-size: 15px;
    color: var(--ui-text-muted);
  }
  .value {
    font-size: clamp(24px, 2.3vw, 34px);
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.03em;
    color: var(--ui-text-highlighted);
    white-space: nowrap;
  }
  .bad .value,
  .bad dd {
    color: var(--signal-bad);
  }
  .track {
    position: relative;
    grid-column: 1 / -1;
    height: 44px;
    margin-top: 6px;
  }
  .track div {
    position: absolute;
  }
  .usual {
    inset: 0 25% 0 45%;
    background: var(--usual-range);
  }
  .line {
    top: 50%;
    right: 0;
    left: 0;
    height: 2px;
    margin-top: -1px;
    background: var(--ui-border);
  }
  .dot {
    top: 50%;
    left: var(--x);
    width: 22px;
    height: 22px;
    margin: -11px;
    background: var(--ui-primary);
    border-radius: 50%;
    transition: left 0.5s;
  }
  .bad .dot {
    width: 28px;
    height: 28px;
    margin: -14px;
    background: var(--signal-bad);
  }
  .bad .distance {
    top: calc(50% - 2px);
    right: 55%;
    left: var(--x);
    height: 4px;
    background: var(--signal-bad);
  }
  dl {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 28px;
    padding-top: 16px;
    margin-top: 26px;
    border-top: 1px solid var(--ui-border);
  }
  dd {
    margin-top: 2px;
    font-size: 18px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ui-text-highlighted);
  }
  .bad dd {
    font-size: clamp(24px, 2.3vw, 34px);
    font-weight: 650;
    letter-spacing: -0.03em;
  }
  @media (max-width: 899px) {
    .name,
    small {
      grid-column: 1 / 3;
    }
    small {
      grid-row: 2;
    }
    .value {
      grid-row: 1 / 3;
      grid-column: 3;
      align-self: center;
    }
    dl {
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot {
      transition: none;
    }
  }
</style>
