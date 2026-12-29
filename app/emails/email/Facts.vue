<script setup lang="ts">
  /** Pairs of a name and its value, one per line. */
  defineProps<{ rows: Array<{ label: string; value: string | number }> }>()
</script>

<template>
  <table
    width="100%"
    cellpadding="0"
    cellspacing="0"
    role="presentation"
    style="margin: 0 0 12px; font-size: 15px; line-height: 1.5"
  >
    <tr v-for="row in rows" :key="row.label">
      <td
        width="50%"
        class="cw-text"
        style="padding: 4px 12px 4px 0; color: #333d37; vertical-align: top; text-align: left"
      >
        {{ row.label }}{{ ' ' }}
      </td>
      <td
        class="cw-strong"
        style="
          padding: 4px 0;
          color: #1f2923;
          font-weight: 600;
          vertical-align: top;
          text-align: right;
        "
      >
        {{ row.value }}<br />
      </td>
    </tr>
  </table>
</template>
