<script setup lang="ts">
  defineProps<{ title: string; saving: boolean }>()
  const open = defineModel<boolean>('open', { required: true })

  let menuTrigger: HTMLElement | null = null

  function onOpenAutoFocus() {
    const menu = document.activeElement?.closest('[role="menu"]')
    const id = menu?.getAttribute('aria-labelledby')
    menuTrigger = id ? document.getElementById(id) : null
  }

  function onCloseAutoFocus(event: Event) {
    if (!menuTrigger?.isConnected) return
    event.preventDefault()
    menuTrigger.focus()
  }
</script>

<template>
  <UModal
    v-model:open="open"
    :content="{ onOpenAutoFocus, onCloseAutoFocus }"
    :title="title"
    :dismissible="!saving"
    :close="!saving"
  >
    <template v-if="$slots.body" #body>
      <fieldset class="min-w-0" :disabled="saving" :inert="saving">
        <slot name="body" />
      </fieldset>
    </template>
    <template v-if="$slots.footer" #footer>
      <fieldset class="contents" :disabled="saving">
        <slot name="footer" />
      </fieldset>
    </template>
  </UModal>
</template>
