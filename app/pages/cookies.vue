<template>
  <DocsReadingPage title="Cookie Policy" subtitle="Effective Date: December 25, 2026">
    <div>
      <h2>1. What Are Cookies?</h2>
      <p>
        Cookies are small text files that a website stores in your browser. Our website also uses
        the browser's own storage, which works in a similar way. In this policy, "cookies" means
        both. The website is run by <strong>Watt Mind Kft.</strong>
      </p>
    </div>

    <div>
      <h2>2. Necessary Cookies</h2>
      <p>The website needs these to work, so they are always on. They are used to:</p>
      <ul>
        <li>keep you signed in and protect the sign-in</li>
        <li>connect a service such as Strava or Garmin when you ask for it</li>
        <li>
          remember your language, currency, time zone, display settings and the notices you closed
        </li>
        <li>keep what you typed or chose until it is sent, for example a chat message</li>
        <li>credit the person whose invitation link you followed</li>
        <li>remember your answer to the cookie banner, for up to 180 days</li>
      </ul>
      <p>
        Cloudflare, which protects and delivers our website, may set a cookie to tell people from
        automated traffic.
      </p>
    </div>

    <div>
      <h2>3. Optional Cookies</h2>
      <p>These are used only after you choose "Accept" in the cookie banner:</p>
      <ul>
        <li>
          <strong>Usage statistics (Google Analytics):</strong> which pages and features are used,
          with your account number and plan when you are signed in. Google sets cookies whose names
          start with <code>_ga</code>. They last up to two years.
        </li>
        <li>
          <strong>Session recordings (Sentry):</strong> for some visits, and when an error happens,
          a recording of how the page behaved. Text is masked and images are left out. An entry in
          your browser's storage holds the recording together until you close the tab.
        </li>
      </ul>
      <p>
        We use no advertising cookies. Error reports without a recording, and measurements of how
        fast some pages load, are sent to Sentry whether or not you accept, because we need them to
        keep the website working. They set no cookies.
      </p>
    </div>

    <div>
      <h2>4. Your Choice</h2>
      <p>
        The website works the same if you reject optional cookies. You can change your answer at any
        time here, with "Cookie settings" at the bottom of our public pages, or in your account
        under Profile settings, Communication. When you withdraw your consent, we delete the Google
        Analytics cookies and stop the statistics and recordings in that browser.
      </p>
      <p>
        <UButton color="neutral" variant="outline" size="lg" @click="reopen">
          {{ t('settings') }}
        </UButton>
      </p>
      <p>You can also delete or block cookies in the settings of your browser.</p>
    </div>

    <div>
      <h2>5. Videos</h2>
      <p>
        Some exercises and coach pages show YouTube videos. We embed them in YouTube's
        privacy-enhanced mode. YouTube may store data in your browser when you play one.
      </p>
    </div>

    <div>
      <h2>6. Changes to This Cookie Policy</h2>
      <p>We update this page when the cookies we use change.</p>
    </div>

    <div>
      <h2>7. Contact Us</h2>
      <p>
        If you have any questions about our use of cookies or other technologies, please contact us
        at:
      </p>
      <div class="address border-l-4 border-default pl-4">
        <p><strong>Watt Mind Kft.</strong></p>
        <p>
          Email:
          <a href="mailto:support@coachwatts.com">support@coachwatts.com</a>
        </p>
      </div>
    </div>
  </DocsReadingPage>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('cookies')
  const { reopen } = useCookieConsent()

  definePageMeta({
    layout: 'public',
    auth: false
  })

  useHead({
    title: 'Cookie Policy',
    meta: [
      {
        name: 'description',
        content:
          'Coach Watts Cookie Policy. Learn about how Watt Mind Kft. uses cookies to improve your experience and how you can manage them.'
      }
    ]
  })
</script>
