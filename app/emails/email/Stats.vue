<script setup lang="ts">
  defineProps<{ stats?: Array<{ label: string; value: string; unit: string }> }>()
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
    <tr>
      <td
        v-for="stat in stats"
        :key="stat.label"
        :width="`${Math.floor(100 / stats.length)}%`"
        style="padding: 14px 6px 14px 0; vertical-align: bottom; text-align: left"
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
          }}<span class="cw-muted" style="font-size: 13px; font-weight: 400; color: #535d57"
            >&nbsp;{{ stat.unit }}</span
          ></span
        >
      </td>
    </tr>
  </table>
</template>
