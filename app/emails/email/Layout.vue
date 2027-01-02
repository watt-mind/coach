<script setup lang="ts">
  import {
    EBody,
    EContainer,
    EHead,
    EHtml,
    EImg,
    ELink,
    EPreview,
    ESection,
    EText
  } from 'vue-email'
  import { computed } from 'vue'

  // Every template passes its own props through, most of which are not for the frame
  defineOptions({ inheritAttrs: false })

  const props = withDefaults(
    defineProps<{
      lang?: string
      copy?: Record<string, string>
      siteUrl?: string
      logoUrl?: string
      unsubscribeUrl?: string
      preview?: string
      /** Why it was sent: a kind the reader can switch off, a service message, or an invitation. */
      kind?: 'optional' | 'account' | 'invite'
      /** Off for an account that no longer exists. */
      settingsLink?: boolean
    }>(),
    {
      lang: 'en',
      siteUrl: 'https://coachwatts.com',
      logoUrl: 'https://coachwatts.com/media/email-logo.png',
      kind: 'optional',
      settingsLink: true
    }
  )

  const settingsUrl = computed(() => `${props.siteUrl}/profile/settings?tab=communication`)
  // Without an account the sender has no unsubscribe token and passes the settings page instead
  const unsubscribeLink = computed(() =>
    props.kind === 'optional' && props.unsubscribeUrl?.includes('/unsubscribe')
      ? props.unsubscribeUrl
      : ''
  )

  // Colors: shared/colors/tokens.json. Inline styles are the light look; mail apps that know the
  // reader's dark mode take these instead. The template needs a dynamic component for them, because
  // it drops a plain style element.
  const css = `
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media (max-width: 600px) {
      .cw-outer { padding: 0 !important; }
      .cw-card { border-width: 0 !important; border-radius: 0 !important; }
      .cw-pad { padding-left: 20px !important; padding-right: 20px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .cw-outer { background-color: #131715 !important; }
      .cw-card { background-color: #1b201e !important; border-color: #2e3632 !important; }
      .cw-panel { background-color: #212724 !important; }
      .cw-line { border-color: #2e3632 !important; }
      .cw-strong { color: #e8ece9 !important; }
      .cw-text { color: #d0d6d2 !important; }
      .cw-muted { color: #a9b2ac !important; }
      .cw-link { color: #6cbd96 !important; }
      .cw-bar { background-color: #38413c !important; }
      .cw-bar-now { background-color: #6cbd96 !important; }
      .cw-zone-0 { background-color: #58a883 !important; }
      .cw-zone-1 { background-color: #7aabee !important; }
      .cw-zone-2 { background-color: #e8c367 !important; }
      .cw-zone-3 { background-color: #e68a45 !important; }
      .cw-zone-4 { background-color: #cf5560 !important; }
      .cw-zone-5 { background-color: #9c8ae6 !important; }
      .cw-zone-6 { background-color: #e089ad !important; }
      .cw-button { background-color: #6cbd96 !important; color: #0d2b1f !important; }
    }
  `
</script>

<template>
  <EHtml :lang="lang">
    <EHead>
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="color-scheme" content="light dark" />
      <meta name="supported-color-schemes" content="light dark" />
      <component :is="'style'">{{ css }}</component>
    </EHead>
    <EBody
      class="cw-outer"
      style="
        margin: 0;
        padding: 32px 0;
        background-color: #f1f3ee;
        font-family:
          -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      "
    >
      <EPreview v-if="preview">{{ preview }}</EPreview>
      <EContainer
        class="cw-card"
        style="
          width: 100%;
          max-width: 560px;
          margin: 0 auto;
          background-color: #ffffff;
          border: 1px solid #dadfd8;
          border-radius: 12px;
          border-collapse: separate;
          overflow: hidden;
        "
      >
        <ESection class="cw-pad" style="padding: 20px 32px; background-color: #0d2b1f">
          <ELink :href="siteUrl" style="color: #ffffff; font-weight: 600; text-decoration: none">
            <EImg :src="logoUrl" width="200" height="16" alt="Coach Watts" style="display: block" />
          </ELink>
        </ESection>

        <ESection class="cw-pad" style="padding: 32px 32px 36px">
          <slot />
        </ESection>

        <ESection
          class="cw-pad cw-line"
          style="padding: 20px 32px 24px; border-top: 1px solid #dadfd8"
        >
          <EText
            v-if="copy?.tagline"
            class="cw-muted"
            style="margin: 0; font-size: 13px; line-height: 1.5; color: #535d57"
          >
            Coach Watts. {{ copy.tagline }}
          </EText>
          <EText
            v-if="kind !== 'invite'"
            class="cw-muted"
            style="margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: #535d57"
          >
            {{ kind === 'optional' ? copy?.enabled : copy?.account }}
          </EText>
          <EText
            v-if="kind !== 'invite' && settingsLink"
            class="cw-muted"
            style="margin: 8px 0 0; font-size: 13px; line-height: 1.8; color: #535d57"
          >
            <ELink
              :href="settingsUrl"
              class="cw-link"
              style="color: #206a4a; text-decoration: underline"
              >{{ copy?.settings ?? 'Email settings' }}</ELink
            >
            <template v-if="unsubscribeLink">
              <br />
              <ELink
                :href="unsubscribeLink"
                class="cw-link"
                style="color: #206a4a; text-decoration: underline"
                >{{ copy?.unsubscribe ?? 'Unsubscribe' }}</ELink
              >
            </template>
          </EText>
        </ESection>
      </EContainer>
    </EBody>
  </EHtml>
</template>
