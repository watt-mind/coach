<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { REVIEW_INTERVALS, reviewTrace } from '~/utils/landing-example'

  /** Tuesday's ride as a power trace; phones show only the last two of the four intervals. */
  const { t } = useTranslate('landing')
  const trace = reviewTrace()

  function chart(width: number, height: number, from: number, to: number) {
    const x = (minute: number) => ((minute - from) / (to - from)) * width
    const y = (watts: number) => height - 34 - ((watts - 60) / 230) * (height - 60)
    return {
      width,
      height,
      targetY: y(250),
      baseY: height - 34,
      noteX: x(51.5),
      intervalWidth: x(from + 8),
      path: `M${trace
        .filter(([minute]) => minute >= from && minute <= to)
        .map(([minute, watts]) => `${x(minute).toFixed(1)} ${y(watts).toFixed(1)}`)
        .join('L')}`,
      intervals: REVIEW_INTERVALS.map((interval, i) => ({
        ...interval,
        number: i + 1,
        x: x(15 + 12 * i),
        middle: x(19 + 12 * i),
        last: i === 3
      })).filter((interval) => interval.x >= 0)
    }
  }
  const charts = [
    { key: 'wide', small: false, ...chart(1300, 360, 0, 75) },
    { key: 'phone', small: true, ...chart(430, 250, 37, 61) }
  ]
</script>

<template>
  <section class="public-section brand-surface bg-default">
    <div class="public-wrap">
      <h2 class="landing-heading">{{ t('review_title') }}</h2>
      <p class="public-lead mt-4.5 text-toned">{{ t('review_text') }}</p>

      <div class="review">
        <div class="note">
          <b>{{ t('review_note_label') }}</b>
          <p>{{ t('review_note') }}</p>
        </div>
        <p class="crop">{{ t('review_crop') }}</p>
        <svg
          v-for="c in charts"
          :key="c.key"
          :class="c.key"
          :viewBox="`0 0 ${c.width} ${c.height}`"
          role="img"
          :aria-label="`${t('review_text')} ${t('review_note')}`"
        >
          <rect
            v-for="interval in c.intervals"
            :key="interval.number"
            :x="interval.x"
            :y="c.targetY"
            :width="c.intervalWidth"
            :height="c.baseY - c.targetY"
            fill="var(--effort-threshold)"
            :opacity="interval.last ? 0.55 : 0.26"
          />
          <path
            :d="`M0 ${c.targetY}H${c.width}`"
            stroke="white"
            stroke-opacity=".5"
            stroke-dasharray="4 6"
          />
          <text :x="c.small ? 20 : 0" :y="c.targetY - 12">{{ t('review_target') }}</text>
          <path
            :d="c.path"
            fill="none"
            stroke="white"
            :stroke-width="c.small ? 2 : 2.4"
            stroke-linejoin="round"
          />
          <g v-for="interval in c.intervals" :key="interval.number" text-anchor="middle">
            <text class="watts" :x="interval.middle" :y="c.height - 46">
              {{ interval.watts }} {{ t('watts') }}
            </text>
            <text :class="{ last: interval.last }" :x="interval.middle" :y="c.height - 10">
              {{ c.small ? '' : t('review_interval') }} {{ interval.number }} · {{ interval.bpm }}
              {{ t('bpm') }}
            </text>
          </g>
          <path
            v-if="!c.small"
            :d="`M${c.noteX} -2V${c.targetY - 4}`"
            stroke="var(--ui-primary)"
            stroke-width="2"
          />
        </svg>
      </div>
    </div>
  </section>
</template>

<style scoped>
  .review {
    margin-top: clamp(36px, 4vw, 56px);
  }
  .note {
    padding: 0 0 28px 20px;
    margin-left: 68.6%;
    font-size: clamp(18px, 1.55vw, 22px);
    line-height: 1.45;
    border-left: 2px solid var(--ui-primary);
  }
  .note b {
    display: block;
    margin-bottom: 6px;
    font-size: 15px;
    font-weight: 600;
    color: var(--ui-primary);
  }
  svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  text {
    font-size: 15px;
    font-weight: 500;
    fill: var(--ui-text-toned);
  }
  .watts {
    font-size: 21px;
    font-weight: 700;
    fill: white;
  }
  .last {
    font-weight: 700;
    fill: var(--signal-bad);
  }
  .phone,
  .crop {
    display: none;
  }
  @media (max-width: 899px) {
    .review {
      display: flex;
      flex-direction: column;
    }
    .wide {
      display: none;
    }
    .phone {
      display: block;
      width: calc(100% + var(--public-gutter) * 2);
      margin-inline: calc(var(--public-gutter) * -1);
    }
    .phone .watts {
      font-size: 18px;
    }
    .crop {
      display: block;
      margin-bottom: 18px;
      font-size: 15px;
      color: var(--ui-text-toned);
    }
    .note {
      order: 1;
      padding: 0 0 0 16px;
      margin: 18px 0 0;
    }
  }
  /* The phone chart is drawn up to twice as large on a tablet, its text is not. */
  @media (min-width: 600px) and (max-width: 899px) {
    .phone text {
      font-size: 9px;
    }
    .phone .watts {
      font-size: 11px;
    }
  }
</style>
