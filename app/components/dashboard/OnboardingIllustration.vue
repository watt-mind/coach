<template>
  <!--
    A watch, a bike computer and a ring send their data to one training day. Drawn with the theme's
    tokens, so it follows light and dark mode. No logos: the services are listed below it.
  -->
  <svg viewBox="0 0 520 280" fill="none" aria-hidden="true" class="block h-auto w-full">
    <!-- Data on its way -->
    <g class="stroke-(--ui-border-accented)" stroke-width="2">
      <path v-for="path in flows" :key="path.d" :d="path.d" />
    </g>
    <g stroke-width="4" stroke-linecap="round">
      <path
        v-for="path in flows"
        :key="path.d"
        :d="path.d"
        :stroke="path.color"
        class="flow"
        pathLength="100"
      />
    </g>

    <!-- Watch -->
    <g transform="translate(34 18)">
      <path
        d="M20 22 24 2h36l4 20ZM20 78l4 20h36l4-20Z"
        class="fill-(--ui-bg-accented)"
        stroke-linejoin="round"
      />
      <rect x="82" y="44" width="5" height="13" rx="2" class="fill-(--ui-text-muted)" />
      <circle cx="42" cy="50" r="40" class="fill-(--ui-text-muted)" />
      <circle cx="42" cy="50" r="34" class="fill-(--ui-bg)" />
      <circle cx="42" cy="50" r="27" stroke-width="5" class="stroke-(--ui-bg-elevated)" />
      <circle
        cx="42"
        cy="50"
        r="27"
        stroke-width="5"
        stroke-linecap="round"
        stroke-dasharray="118 170"
        transform="rotate(-90 42 50)"
        :stroke="chartColors.orange"
      />
      <path
        d="M26 51h8l5-11 7 20 5-9h7"
        :stroke="chartColors.red"
        stroke-width="3.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </g>

    <!-- Bike computer -->
    <g transform="translate(118 92)">
      <rect width="78" height="108" rx="15" class="fill-(--ui-text-muted)" />
      <rect x="7" y="7" width="64" height="94" rx="9" class="fill-(--ui-bg)" />
      <rect x="15" y="16" width="26" height="6" rx="3" class="fill-(--ui-border-accented)" />
      <text x="15" y="49" font-size="27" font-weight="600" class="fill-(--ui-text-highlighted)">
        245
      </text>
      <path
        d="M15 92V80l8-7 8 5 9-15 8 9 7-5 8 8v17Z"
        :fill="chartColors.blue"
        stroke-linejoin="round"
      />
    </g>

    <!-- Ring: sleep and recovery -->
    <g transform="translate(36 180)">
      <ellipse cx="38" cy="42" rx="34" ry="36" stroke-width="13" class="stroke-(--ui-text-muted)" />
      <path
        d="M14 25a28 31 0 0 1 24-14"
        stroke-width="3"
        stroke-linecap="round"
        class="stroke-(--ui-border-accented)"
      />
      <path d="M46 32a14 14 0 1 0 6 19 11 11 0 0 1-6-19Z" :fill="chartColors.purple" />
    </g>

    <!-- The training day it all ends in -->
    <g transform="translate(314 30)">
      <rect
        x="1"
        y="1"
        width="186"
        height="218"
        rx="18"
        stroke-width="2"
        class="fill-(--ui-bg) stroke-(--ui-border-accented)"
      />
      <circle cx="31" cy="34" r="13" class="fill-(--ui-primary)" />
      <path
        d="m25 34 4.5 4.5 8-9"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="stroke-(--ui-bg)"
      />
      <rect x="54" y="24" width="84" height="8" rx="4" class="fill-(--ui-text-highlighted)" />
      <rect x="54" y="38" width="56" height="6" rx="3" class="fill-(--ui-border-accented)" />
      <rect
        v-for="bar in bars"
        :key="bar.x"
        :x="bar.x"
        :y="168 - bar.height"
        :width="bar.width"
        :height="bar.height"
        rx="4"
        :fill="bar.color"
      />
      <path d="M18 176h152" stroke-width="2" class="stroke-(--ui-border)" />
      <rect x="18" y="190" width="98" height="7" rx="3.5" class="fill-(--ui-border-accented)" />
    </g>
  </svg>
</template>

<script setup lang="ts">
  const flows = [
    { d: 'M126 68C210 68 218 96 314 96', color: 'var(--color-data-orange)' },
    { d: 'M196 146H314', color: 'var(--color-data-blue)' },
    { d: 'M114 222C210 222 218 194 314 194', color: 'var(--color-data-purple)' }
  ]

  /** One interval workout: warm-up, three efforts with easy riding between them, cool-down. */
  const bars = [
    { x: 18, width: 26, height: 38, color: 'var(--color-data-blue)' },
    { x: 47, width: 18, height: 96, color: 'var(--color-data-orange)' },
    { x: 68, width: 10, height: 30, color: 'var(--color-data-green)' },
    { x: 81, width: 18, height: 96, color: 'var(--color-data-orange)' },
    { x: 102, width: 10, height: 30, color: 'var(--color-data-green)' },
    { x: 115, width: 18, height: 96, color: 'var(--color-data-orange)' },
    { x: 136, width: 34, height: 26, color: 'var(--color-data-blue)' }
  ]
</script>

<style scoped>
  .flow {
    stroke-dasharray: 8 92;
    stroke-dashoffset: 40;
  }

  @media (prefers-reduced-motion: no-preference) {
    .flow {
      animation: flow 3.2s linear infinite;
    }

    .flow:nth-child(2) {
      animation-delay: -1.1s;
    }

    .flow:nth-child(3) {
      animation-delay: -2.2s;
    }
  }

  @keyframes flow {
    from {
      stroke-dashoffset: 100;
    }

    to {
      stroke-dashoffset: 0;
    }
  }
</style>
