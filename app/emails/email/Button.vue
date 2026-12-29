<script setup lang="ts">
  import { EButton, ELink } from 'vue-email'
  import { computed } from 'vue'

  const props = defineProps<{
    href: string
    /** The campaign parameters of this email, starting with "?". */
    utmQuery?: string
    /** Which link of the email this is, for the statistics. */
    content?: string
    /** A plain link below the main button. */
    link?: boolean
  }>()

  // Built by hand: the templates run in a sandbox that has no URL class
  const url = computed(() => {
    const query = props.utmQuery?.replace(/^\?/, '')
    if (!query) return props.href
    const [address, anchor] = props.href.split('#')
    return [
      address,
      address!.includes('?') ? '&' : '?',
      query,
      props.content ? `&utm_content=${encodeURIComponent(props.content)}` : '',
      anchor ? `#${anchor}` : ''
    ].join('')
  })
</script>

<template>
  <p v-if="link" style="margin: 0 0 8px; font-size: 15px; line-height: 1.6">
    <ELink :href="url" class="cw-link" style="color: #206a4a; text-decoration: underline"
      ><slot
    /></ELink>
  </p>
  <div v-else style="margin: 24px 0 20px">
    <EButton
      :href="url"
      class="cw-button"
      :px="24"
      :py="14"
      :style="{
        backgroundColor: '#206a4a',
        color: '#ffffff',
        borderRadius: '10px',
        fontSize: '16px',
        fontWeight: '600'
      }"
      ><slot
    /></EButton>
  </div>
</template>
