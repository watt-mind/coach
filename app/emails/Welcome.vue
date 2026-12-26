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
    ELink,
    EFont
  } from 'vue-email'

  import { computed } from 'vue'

  const props = withDefaults(
    defineProps<{
      lang?: string
      copy?: Record<string, string>
      name?: string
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
  const connectSourceUrl = computed(() => `${props.siteUrl}/settings/apps`)
  const discordUrl = 'https://discord.gg/dPYkzg49T9'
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
      copy?.preview ??
      `Step 1 complete. Connect your first data source and join the Coach Watts community.`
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
            >{{ copy?.heading ?? `You're in. Ready to train smarter?` }}</EHeading
          >

          <EText style="font-size: 16px; line-height: 1.6; color: #71717a; margin-bottom: 14px">{{
            copy?.greeting ?? `Hi ${name || 'Athlete'},`
          }}</EText>

          <EText style="font-size: 16px; line-height: 1.6; color: #71717a; margin-bottom: 16px">{{
            copy?.intro ??
            `Welcome to Coach Watts. Your account is ready, and we're excited to help you optimize your training with AI-driven insights tailored specifically for you.`
          }}</EText>

          <EContainer
            style="
              background-color: #fafafa;
              border: 1px solid #e4e4e7;
              border-radius: 12px;
              padding: 16px;
              margin-bottom: 24px;
            "
          >
            <EText
              style="
                font-size: 10px;
                font-weight: 900;
                color: #71717a;
                margin: 0 0 6px;
                letter-spacing: 0.2em;
                text-transform: uppercase;
              "
              >{{ copy?.next ?? `Next Step` }}</EText
            >
            <EText style="font-size: 15px; color: #52525b; font-weight: 600; margin: 0">{{
              copy?.connect ??
              `Connect your first training source to unlock your dashboard (takes about 2 minutes).`
            }}</EText>
          </EContainer>

          <EText style="font-size: 16px; font-weight: 600; color: #09090b; margin-bottom: 12px">{{
            copy?.why ?? `Why connect your data?`
          }}</EText>

          <ul
            style="
              font-size: 15px;
              line-height: 1.6;
              color: #71717a;
              margin: 0 0 28px;
              padding-left: 20px;
            "
          >
            <li style="margin-bottom: 8px">
              <strong style="color: #09090b">{{ copy?.tracking ?? `Automated Tracking:` }}</strong>
              {{ copy?.trackingText ?? `No more manual entry. Your workouts sync instantly. ` }}
            </li>
            <li style="margin-bottom: 8px">
              <strong style="color: #09090b">{{ copy?.analysis ?? `Deep AI Analysis:` }}</strong>
              {{ copy?.analysisText ?? `Get expert-level feedback on every session. ` }}
            </li>
            <li style="margin-bottom: 8px">
              <strong style="color: #09090b">{{
                copy?.guidance ?? `Personalized Guidance:`
              }}</strong>
              {{ copy?.guidanceText ?? `Recommendations that adapt to your fatigue and goals. ` }}
            </li>
            <li>
              <strong style="color: #09090b">{{ copy?.prediction ?? `Smart Predictions:` }}</strong>
              {{ copy?.predictionText ?? `See how your fitness evolves over time. ` }}
            </li>
          </ul>

          <div style="text-align: center; margin-bottom: 18px">
            <EButton
              :href="connectSourceUrl + (utmQuery || '') + '&utm_content=cta_connect_first_source'"
              style="
                background-color: #00c16a;
                background: linear-gradient(135deg, #00dc82 0%, #00c16a 100%);
                color: #ffffff;
                padding: 14px 28px;
                border-radius: 12px;
                font-weight: 600;
                text-decoration: none;
                display: inline-block;
                text-align: center;
              "
            >
              {{ copy?.action ?? ` Connect Your First Data Source ` }}
            </EButton>
          </div>
          <EText style="font-size: 13px; color: #71717a; line-height: 1.6; margin: 0 0 22px">
            {{ copy?.paste ?? ` If the button does not work, copy and paste this link:` }}
            <ELink
              :href="connectSourceUrl + (utmQuery || '') + '&utm_content=cta_connect_first_source'"
              style="color: #00c16a; text-decoration: underline"
            >
              {{ connectSourceUrl + (utmQuery || '') + '&utm_content=cta_connect_first_source' }}
            </ELink>
          </EText>

          <EContainer
            style="
              background-color: #fafafa;
              border: 1px solid #e4e4e7;
              border-radius: 12px;
              padding: 16px;
            "
          >
            <EText
              style="
                font-size: 10px;
                font-weight: 900;
                color: #71717a;
                margin: 0 0 6px;
                letter-spacing: 0.2em;
                text-transform: uppercase;
              "
              >{{ copy?.community ?? `Community` }}</EText
            >
            <EText style="font-size: 15px; line-height: 1.6; color: #52525b; margin: 0">
              {{
                copy?.join ??
                ` Questions or feedback? Join our Discord community and connect with other athletes:`
              }}
              <ELink
                :href="discordUrl + (utmQuery || '') + '&utm_content=join_discord'"
                style="color: #00c16a; text-decoration: underline"
              >
                {{ copy?.discord ?? ` Join Coach Watts on Discord ` }}
              </ELink>
            </EText>
          </EContainer>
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
