<script setup lang="ts">
  import type { SessionStep } from '~/utils/landing-example'

  /**
   * A session as bars: width is time, height is power, colour is the zone.
   * With `planned`, the planned session stays visible as outlines behind the bars.
   */
  const props = defineProps<{
    steps: SessionStep[]
    planned?: SessionStep[]
    compact?: boolean
    /** Show the planned session first and change it into `steps` after half a second. */
    startsAsPlanned?: boolean
  }>()

  const HEIGHT = 1.15
  const EFFORT = { 2: 'easy', 3: 'tempo', 4: 'threshold', 5: 'max' } as const
  const zone = (step: SessionStep) => `var(--effort-${EFFORT[step.zone]})`

  /** Neighbours of the same height are drawn as one block. */
  const joinsNext = (index: number) => {
    const [current, next] = [props.steps[index]!, props.steps[index + 1]]
    return Boolean(next && next.zone === current.zone && next.power === current.power)
  }
</script>

<template>
  <div class="bars" :class="{ compact }" aria-hidden="true">
    <div v-for="(step, i) in steps" :key="i" class="slot" :style="{ flexGrow: step.minutes }">
      <div
        v-if="planned"
        class="ghost"
        :style="{
          height: `${(planned[i]!.power / HEIGHT) * 100}%`,
          '--zone': zone(planned[i]!)
        }"
      />
      <div
        class="bar"
        :class="{ joined: joinsNext(i), 'from-planned': startsAsPlanned && planned }"
        :style="{
          transform: `scaleY(${step.power / HEIGHT})`,
          background: zone(step),
          transitionDelay: `${i * 18}ms`,
          '--planned': planned ? planned[i]!.power / HEIGHT : undefined,
          '--planned-zone': planned ? zone(planned[i]!) : undefined
        }"
      />
    </div>
  </div>
</template>

<style scoped>
  .bars {
    --gap: 4px;
    display: flex;
    gap: var(--gap);
    width: 100%;
    height: 100%;
  }
  .compact {
    --gap: 0px;
  }
  .slot {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
  }
  .bar,
  .ghost {
    position: absolute;
    inset: 0;
    transform-origin: bottom;
  }
  .bar {
    transition:
      transform 0.7s cubic-bezier(0.2, 0.8, 0.2, 1),
      background-color 0.4s;
  }
  .from-planned {
    animation: from-planned 0.7s 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
  }
  @keyframes from-planned {
    from {
      background: var(--planned-zone);
      transform: scaleY(var(--planned));
    }
  }
  .bar.joined {
    right: calc(var(--gap) * -1 - 0.5px);
  }
  .ghost {
    top: auto;
    background: color-mix(in srgb, var(--zone) 34%, transparent);
    box-shadow:
      inset 2px 2px var(--zone),
      inset -2px 0 var(--zone);
    transition: opacity 0.5s;
  }
  .compact .ghost {
    box-shadow: inset 0 2px var(--zone);
  }
  @media (prefers-reduced-motion: reduce) {
    .bar,
    .ghost {
      transition: none;
      animation: none;
    }
  }
</style>
