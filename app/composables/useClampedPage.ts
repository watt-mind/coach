import type { Ref } from 'vue'

/** Goes back to the last page when a list becomes too short for the page that is open. */
export function useClampedPage(page: Ref<number>, total: () => number, itemsPerPage: number) {
  watch(total, (count) => {
    page.value = Math.min(page.value, Math.max(1, Math.ceil(count / itemsPerPage)))
  })
}
