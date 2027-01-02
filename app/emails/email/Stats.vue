<script setup lang="ts">
  import { computed } from 'vue'

  const props = defineProps<{
    stats?: Array<{ label: string; value: string; unit: string; usual?: string }>
  }>()

  /** Three in a row fit on a phone. */
  const rows = computed(() => {
    const stats = props.stats ?? []
    return stats.flatMap((_, index) => (index % 3 ? [] : [stats.slice(index, index + 3)]))
  })
</script>

<template>
  <table
    v-if="stats?.length"
    width="100%"
    cellpadding="0"
    cellspacing="0"
    role="presentation"
    class="cw-line"
    style="
      margin: 0 0 24px;
      border-top: 1px solid #dadfd8;
      border-bottom: 1px solid #dadfd8;
      border-collapse: separate;
    "
  >
    <tr v-for="(row, index) in rows" :key="index">
      <td
        v-for="stat in row"
        :key="stat.label"
        width="33%"
        :style="`padding: ${index ? 0 : 14}px 6px 14px 0; vertical-align: top; text-align: left`"
      >
        <span
          class="cw-muted"
          style="display: block; font-size: 13px; line-height: 1.4; color: #535d57"
          >{{ stat.label }}</span
        >
        {{ ' ' }}
        <span
          class="cw-strong"
          style="
            display: block;
            font-size: 20px;
            line-height: 1.5;
            font-weight: 600;
            color: #1f2923;
            white-space: nowrap;
          "
          >{{ stat.value
          }}<span class="cw-muted" style="font-size: 13px; font-weight: 400; color: #535d57">{{
            stat.unit && `&nbsp;${stat.unit}`
          }}</span></span
        >{{ ' ' }}
        <span
          v-if="stat.usual"
          class="cw-muted"
          style="display: block; font-size: 12px; line-height: 1.4; color: #535d57"
          >{{ stat.usual }}</span
        >
        <!-- Ends the line in the plain text and takes no room in the email -->
        <span style="display: block; font-size: 0; line-height: 0"><br /></span>
      </td>
    </tr>
  </table>
</template>
