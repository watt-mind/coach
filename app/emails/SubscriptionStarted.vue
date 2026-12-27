<script setup lang="ts">
  import {
    EText,
    EContainer,
    EHeading,
    EButton,
    EHtml,
    EHead,
    EPreview,
    EBody,
    ESection,
    EImg,
    EHr,
    ELink,
    EFont
  } from 'vue-email'

  withDefaults(
    defineProps<{
      lang?: string
      copy?: Record<string, string>
      name?: string
      tier: string
      siteUrl?: string
      logoUrl?: string
      unsubscribeUrl?: string
      utmQuery?: string
    }>(),
    {
      siteUrl: 'https://coachwatts.com',
      logoUrl: 'https://coachwatts.com/icon.png'
    }
  )
</script>

<template>
  <EHtml :lang="lang || 'en'">
    <EHead>
      <EFont
        font-family="Public Sans"
        fallback-font-family="sans-serif"
        :web-font="{
          url: 'https://fonts.gstatic.com/s/publicsans/v14/ijwQs572Xtc6ZYQws9YVwnNGfJ4.woff2',
          format: 'woff2'
        }"
        :font-weight="400"
        font-style="normal"
      />
    </EHead>
    <EPreview>{{
      copy?.preview ?? `Your ${tier} plan is active. Advanced coaching is unlocked.`
    }}</EPreview>
    <EBody
      style="
        background-color: #f4f4f5;
        font-family:
          'Public Sans',
          Inter,
          -apple-system,
          BlinkMacSystemFont,
          'Segoe UI',
          Roboto,
          sans-serif;
        padding: 40px 0;
      "
    >
      <EContainer
        style="
          background-color: #ffffff;
          margin: 0 auto;
          border-radius: 12px;
          border: 1px solid #e4e4e7;
          overflow: hidden;
          max-width: 600px;
          box-shadow:
            0 4px 6px -1px rgba(0, 0, 0, 0.05),
            0 2px 4px -1px rgba(0, 0, 0, 0.06);
        "
      >
        <!-- Top Gradient Accent -->
        <ESection
          style="
            background: linear-gradient(135deg, #00dc82 0%, #00c16a 100%);
            height: 4px;
            width: 100%;
          "
        ></ESection>

        <!-- Header -->
        <ESection style="padding: 32px 40px 0; text-align: center">
          <ELink :href="siteUrl + (utmQuery || '')">
            <EImg
              :src="logoUrl"
              width="64"
              height="64"
              alt="Coach Watts"
              style="margin: 0 auto; border-radius: 12px; display: block"
            />
          </ELink>
        </ESection>

        <!-- Main Content (Slot) -->
        <ESection style="padding: 32px 40px">
          <EHeading
            style="
              font-size: 28px;
              line-height: 1.3;
              font-weight: 700;
              color: #09090b;
              margin-top: 0;
              margin-bottom: 20px;
              letter-spacing: -0.025em;
            "
            >{{ copy?.heading ?? `${tier} is active` }}</EHeading
          >

          <EText style="font-size: 16px; line-height: 1.6; color: #71717a; margin-bottom: 14px">{{
            copy?.greeting ?? `Hi ${name || 'Athlete'},`
          }}</EText>

          <EText style="font-size: 16px; line-height: 1.6; color: #71717a; margin-bottom: 18px">
            {{ copy?.intro ?? ` Your upgraded plan is live. ` }}
          </EText>

          <EContainer
            style="
              background-color: #fafafa;
              border-left: 4px solid #00dc82;
              padding: 20px;
              margin-bottom: 24px;
              border-radius: 4px;
              border-top: 1px solid #e4e4e7;
              border-right: 1px solid #e4e4e7;
              border-bottom: 1px solid #e4e4e7;
            "
          >
            <EText
              style="
                font-size: 16px;
                font-weight: 600;
                color: #09090b;
                margin-top: 0;
                margin-bottom: 12px;
              "
              >{{ copy?.changes ?? `What changes now:` }}</EText
            >
            <ul
              style="
                font-size: 15px;
                line-height: 1.6;
                color: #71717a;
                margin: 0;
                padding-left: 20px;
              "
            >
              <li style="margin-bottom: 6px">
                {{ copy?.sync ?? `Automatic sync with your connected apps` }}
              </li>
              <li style="margin-bottom: 6px">
                {{ copy?.automatic ?? `Automatic analysis, set up in your AI settings` }}
              </li>
              <li v-if="tier === 'PRO'" style="margin-bottom: 6px">
                {{ copy?.model ?? ` Our most capable AI model, to choose in your AI settings ` }}
              </li>
              <li>{{ copy?.limits ?? `Higher limits for chat, workout analyses and plans` }}</li>
            </ul>
          </EContainer>

          <div style="text-align: center; margin-bottom: 18px">
            <EButton
              :href="
                siteUrl + '/dashboard' + (utmQuery || '') + '&utm_content=cta_use_pro_features'
              "
              style="
                background: linear-gradient(135deg, #00dc82 0%, #00c16a 100%);
                color: #ffffff;
                padding: 14px 28px;
                border-radius: 12px;
                font-weight: 600;
                text-decoration: none;
                display: inline-block;
              "
            >
              {{ copy?.action ?? ` Open Coach Watts ` }}
            </EButton>
          </div>
        </ESection>

        <!-- Footer -->
        <ESection
          style="background-color: #fafafa; padding: 32px 40px; border-top: 1px solid #e4e4e7"
        >
          <EText style="font-size: 14px; font-weight: 600; color: #09090b; margin: 0 0 8px">
            Coach Watts
          </EText>
          <EText style="font-size: 12px; color: #71717a; line-height: 1.6; margin: 0 0 16px">
            {{ copy?.tagline ?? ` AI-powered endurance coaching that adapts to you. ` }}
          </EText>
          <EText style="font-size: 12px; color: #a1a1aa; line-height: 1.6; margin: 0">
            {{
              copy?.registered ?? ` You're receiving this because you registered at Coach Watts.`
            }}
            <br />
            {{ copy?.before ?? `You can` }}
            <ELink
              :href="unsubscribeUrl || siteUrl + '/profile/settings?tab=communication'"
              style="color: #00c16a; text-decoration: underline"
            >
              {{ copy?.preferences ?? ` manage your email preferences ` }}
            </ELink>
            {{ copy?.after ?? `at any time. ` }}
          </EText>
        </ESection>
      </EContainer>
    </EBody>
  </EHtml>
</template>
