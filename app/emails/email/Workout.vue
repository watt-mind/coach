<script setup lang="ts">
  /** What happened in a workout, worked out from its numbers (server/utils/workout-email-report.ts). */
  defineProps<{
    copy?: Record<string, string>
    /** Title, sport and day. */
    workoutLine?: string
    report?: {
      headline: string
      summary: string
      stats: Array<{ label: string; value: string; unit: string; usual?: string }>
      shape?: {
        label: string
        columns: Array<{ height: number; zone: number }>
        start: string
        end: string
      }
      zones?: Array<{ name: string; time: string; percent: number; zone: number }>
      findings: Array<{ title: string; text: string }>
      efforts?: Array<{ label: string; value: string }>
      plan?: { verdict?: string; rows: Array<{ label: string; planned: string; done: string }> }
      week?: {
        columns: Array<{ label: string; value: string; height: number; current: boolean }>
        text: string
        fitness?: Array<{ label: string; value: string; unit: string; usual?: string }>
        fitnessText?: string
      }
      next?: { title: string; detail: string; note?: string }
      event?: string
    }
  }>()

  // Colors: `zones` and `light.data` in shared/colors/tokens.json
  const zoneColors = ['#2e815d', '#4c84d4', '#e3b34c', '#d8703a', '#b03b4a', '#7861bf', '#cb6b99']
  const cell = 'font-size: 14px; line-height: 1.5; padding: 4px 0'
  const small = 'font-size: 12px; line-height: 1.4; color: #535d57'
</script>

<template>
  <EmailText v-if="workoutLine" muted>{{ workoutLine }}</EmailText>
  <template v-if="report">
    <EmailTitle>{{ report.headline }}</EmailTitle>
    <EmailText>{{ report.summary }}</EmailText>

    <EmailStats :stats="report.stats" />

    <template v-if="report.shape">
      <EmailHeading>{{ report.shape.label }}</EmailHeading>
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
        <tr>
          <td
            v-for="(column, index) in report.shape.columns"
            :key="index"
            height="72"
            style="vertical-align: bottom; padding: 0 1px 0 0; font-size: 0; line-height: 0"
          >
            <span
              :class="`cw-zone-${column.zone}`"
              :style="`display: block; height: ${column.height}px; background-color: ${zoneColors[column.zone]}; font-size: 0; line-height: 0`"
            ></span>
          </td>
        </tr>
      </table>
      <table
        width="100%"
        cellpadding="0"
        cellspacing="0"
        role="presentation"
        style="margin: 0 0 12px"
      >
        <tr>
          <td class="cw-muted" :style="`${small}; padding-top: 4px; text-align: left`">
            {{ report.shape.start }}{{ ' ' }}
          </td>
          <td class="cw-muted" :style="`${small}; padding-top: 4px; text-align: right`">
            {{ report.shape.end }}
          </td>
        </tr>
      </table>
    </template>

    <table
      v-if="report.zones?.length"
      width="100%"
      cellpadding="0"
      cellspacing="0"
      role="presentation"
      style="margin: 0 0 24px"
    >
      <tr v-for="zone in report.zones" :key="zone.name">
        <td width="42%" class="cw-text" :style="`${cell}; padding-right: 8px; color: #333d37`">
          {{ zone.name }}{{ ' ' }}
        </td>
        <td width="34%" style="vertical-align: middle">
          <span
            :class="`cw-zone-${zone.zone}`"
            :style="`display: block; width: ${Math.max(zone.percent, 2)}%; height: 10px; border-radius: 3px; background-color: ${zoneColors[zone.zone]}; font-size: 0; line-height: 0`"
          ></span>
        </td>
        <td
          width="24%"
          class="cw-strong"
          :style="`${cell}; color: #1f2923; font-weight: 600; text-align: right; white-space: nowrap`"
        >
          {{ zone.time }}<br />
        </td>
      </tr>
    </table>

    <template v-if="report.plan">
      <EmailHeading>{{ copy?.plan }}</EmailHeading>
      <table
        width="100%"
        cellpadding="0"
        cellspacing="0"
        role="presentation"
        :style="`margin: 0 0 ${report.plan.verdict ? 8 : 24}px`"
      >
        <tr>
          <td width="40%"></td>
          <td width="30%" class="cw-muted" :style="`${small}; text-align: right`">
            {{ copy?.planned }}{{ ' ' }}
          </td>
          <td width="30%" class="cw-muted" :style="`${small}; text-align: right`">
            {{ copy?.done }}<br />
          </td>
        </tr>
        <tr v-for="row in report.plan.rows" :key="row.label">
          <td class="cw-text" :style="`${cell}; color: #333d37`">{{ row.label }}{{ ' ' }}</td>
          <td class="cw-text" :style="`${cell}; color: #333d37; text-align: right`">
            {{ row.planned }}{{ ' ' }}
          </td>
          <td
            class="cw-strong"
            :style="`${cell}; color: #1f2923; font-weight: 600; text-align: right`"
          >
            {{ row.done }}<br />
          </td>
        </tr>
      </table>
      <EmailText v-if="report.plan.verdict">{{ report.plan.verdict }}</EmailText>
    </template>

    <template v-if="report.efforts?.length">
      <EmailHeading>{{ copy?.efforts }}</EmailHeading>
      <EmailFacts :rows="report.efforts" />
    </template>

    <template v-if="report.findings.length">
      <EmailHeading>{{ copy?.stood_out }}</EmailHeading>
      <EmailText v-for="finding in report.findings" :key="finding.title">
        <strong class="cw-strong" style="color: #1f2923">{{ finding.title }}</strong><br />{{
          finding.text
        }}
      </EmailText>
    </template>

    <slot />

    <template v-if="report.week">
      <EmailHeading>{{ copy?.week }}</EmailHeading>
      <table
        width="100%"
        cellpadding="0"
        cellspacing="0"
        role="presentation"
        style="margin: 0 0 12px"
      >
        <tr>
          <td
            v-for="column in report.week.columns"
            :key="column.label"
            width="25%"
            style="vertical-align: top; padding: 0 8px 0 0"
          >
            <!-- From the top, so that the bars stay on one line when a label takes two -->
            <span
              :style="`display: block; height: ${56 - column.height}px; font-size: 0; line-height: 0`"
            ></span>
            <span
              :class="column.current ? 'cw-strong' : 'cw-muted'"
              :style="`display: block; font-size: 13px; line-height: 1.6; color: ${column.current ? '#1f2923' : '#535d57'}; font-weight: ${column.current ? 600 : 400}`"
              >{{ column.value }}</span>{{ ' ' }}
            <span
              :class="column.current ? 'cw-bar-now' : 'cw-bar'"
              :style="`display: block; height: ${column.height}px; background-color: ${column.current ? '#206a4a' : '#d6dcd5'}; font-size: 0; line-height: 0`"
            ></span>
            <span class="cw-muted" :style="`display: block; ${small}; padding-top: 4px`">{{
              column.label
            }}</span>
            <span style="display: block; font-size: 0; line-height: 0"><br /></span>
          </td>
        </tr>
      </table>
      <EmailText>{{ report.week.text }}</EmailText>
      <template v-if="report.week.fitness">
        <EmailStats :stats="report.week.fitness" />
        <EmailText>{{ report.week.fitnessText }}</EmailText>
      </template>
    </template>

    <EmailPanel v-if="report.next || report.event" :label="copy?.next">
      <EmailText v-if="report.next">
        <strong class="cw-strong" style="color: #1f2923">{{ report.next.title }}</strong><br />{{
          report.next.detail
        }}
        <template v-if="report.next.note"><br />{{ report.next.note }}</template>
      </EmailText>
      <EmailText v-if="report.event">{{ report.event }}</EmailText>
    </EmailPanel>
  </template>
</template>
