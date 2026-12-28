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
      showShortWorkout?: boolean
      copy?: Record<string, string>
      name?: string
      date: string
      recommendation: string
      reasoning: string
      siteUrl?: string
      logoUrl?: string
      unsubscribeUrl?: string
      utmQuery?: string
    }>(),
    {
      showShortWorkout: undefined,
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
      copy ? `${copy.ready} · ${date}` : `Your training focus for ${date} is ready.`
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
              font-size: 24px;
              line-height: 1.3;
              font-weight: 700;
              color: #09090b;
              margin-top: 0;
              margin-bottom: 18px;
              letter-spacing: -0.025em;
            "
            >{{ copy?.title || 'Your plan for today' }}</EHeading
          >

          <EText style="font-size: 16px; line-height: 1.6; color: #71717a; margin-bottom: 14px">{{
            copy?.greeting || `Hi ${name || 'Athlete'},`
          }}</EText>

          <EText style="font-size: 15px; line-height: 1.6; color: #71717a; margin: 0 0 20px">
            {{ copy ? '' : ' For ' }}<strong style="color: #09090b">{{ date }}</strong
            >{{
              copy
                ? ' ' + copy.intro
                : ", here's the highest-value move based on your latest training and recovery signals. "
            }}
          </EText>

          <EContainer
            style="
              background-color: #fafafa;
              border-radius: 12px;
              padding: 20px;
              margin-bottom: 14px;
              border: 1px solid #e4e4e7;
            "
          >
            <EText
              style="
                font-size: 10px;
                font-weight: 900;
                color: #a1a1aa;
                text-transform: uppercase;
                letter-spacing: 0.2em;
                margin: 0 0 8px;
              "
              >{{ copy?.action || 'Do This' }}</EText
            >
            <EText
              style="font-size: 24px; font-weight: 700; color: #00c16a; margin: 0; line-height: 1.2"
              >{{ recommendation }}</EText
            >
          </EContainer>

          <EContainer
            style="
              background-color: #fafafa;
              border-radius: 12px;
              padding: 20px;
              margin-bottom: 14px;
              border: 1px solid #e4e4e7;
            "
          >
            <EText
              style="
                font-size: 10px;
                font-weight: 900;
                color: #a1a1aa;
                text-transform: uppercase;
                letter-spacing: 0.2em;
                margin: 0 0 8px;
              "
              >{{ copy?.why || 'Why Now' }}</EText
            >
            <EText style="font-size: 15px; line-height: 1.6; color: #52525b; margin: 0">{{
              reasoning
            }}</EText>
          </EContainer>

          <EContainer
            v-if="showShortWorkout ?? recommendation === 'PROCEED'"
            style="
              background-color: #fafafa;
              border-radius: 12px;
              padding: 20px;
              margin-bottom: 28px;
              border: 1px solid #e4e4e7;
            "
          >
            <EText
              style="
                font-size: 10px;
                font-weight: 900;
                color: #a1a1aa;
                text-transform: uppercase;
                letter-spacing: 0.2em;
                margin: 0 0 8px;
              "
              >{{ copy?.short || 'If Time Is Tight' }}</EText
            >
            <EText style="font-size: 15px; line-height: 1.6; color: #52525b; margin: 0">{{
              copy?.tip ||
              'Do a 20-30 minute easy version and keep your routine alive. Consistency beats perfect execution.'
            }}</EText>
          </EContainer>

          <div style="text-align: center; margin-bottom: 18px">
            <EButton
              :href="
                siteUrl + '/dashboard' + (utmQuery || '') + '&utm_content=cta_view_today_options'
              "
              style="
                background: linear-gradient(135deg, #00dc82 0%, #00c16a 100%);
                color: #ffffff;
                padding: 14px 28px;
                border-radius: 12px;
                font-weight: 600;
                text-decoration: none;
                display: inline-block;
                width: auto;
              "
            >
              {{ copy?.cta || ' See Full Session Options ' }}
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
            {{ copy?.tagline || ' AI-powered endurance coaching that adapts to you. ' }}
          </EText>
          <EText style="font-size: 12px; color: #a1a1aa; line-height: 1.6; margin: 0">
            {{ copy?.footer || " You're receiving this because you registered at Coach Watts." }}
            <br />
            {{ copy ? '' : 'You can' }}
            <ELink
              :href="unsubscribeUrl || siteUrl + '/profile/settings?tab=communication'"
              style="color: #00c16a; text-decoration: underline"
            >
              {{ copy?.manage || ' manage your email preferences ' }}
            </ELink>
            {{ copy ? '' : 'at any time. ' }}
          </EText>
        </ESection>
      </EContainer>
    </EBody>
  </EHtml>
</template>
