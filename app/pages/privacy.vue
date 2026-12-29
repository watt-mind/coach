<template>
  <DocsReadingPage title="Privacy Policy" subtitle="Effective Date: December 30, 2026">
    <div>
      <h2>1. Introduction</h2>
      <p>
        Welcome to Coach Watts ("we," "our," or "us"). This service is operated by
        <strong>Watt Mind Kft.</strong>, a company headquartered in Gödöllő, Hungary. We are
        committed to protecting the privacy of your personal and physiological information. This
        Privacy Policy explains how we collect, use, and safeguard your data when you use our
        AI-powered coaching website and mobile app (the "Service").
      </p>
    </div>

    <div>
      <h2>2. Information We Collect</h2>
      <p>
        We act on the principle of Data Minimization, collecting only what is strictly necessary to
        provide accurate AI coaching.
      </p>

      <div>
        <div>
          <h3>A. Account & Identity Data</h3>
          <p>
            <strong>Identifiers:</strong> Name, email address, profile picture, and authentication
            credentials (via providers like Google, Apple, or email).
          </p>
        </div>

        <div>
          <h3>B. Sensitive Health & Biometric Data</h3>
          <p class="mb-4 border-l-4 border-primary pl-4">
            <strong>Note:</strong> Under Hungarian and European Union Law (GDPR), this is classified
            as "Sensitive Data" which requires your explicit consent.
          </p>
          <p>
            We collect this data when you connect a service (such as Strava, Garmin or WHOOP), when
            you allow the mobile app to read Apple Health or Health Connect, and when you enter it
            yourself, for example in a check-in. It includes:
          </p>
          <ul>
            <li>
              <strong>Performance Metrics:</strong> Power outputs (Watts), Heart Rate, GPS routes,
              speed, cadence, and duration.
            </li>
            <li>
              <strong>Biometrics:</strong> Weight, height, date of birth (used for age and heart
              rate zone calculation), FTP, Vo2Max.
            </li>
            <li>
              <strong>Recovery:</strong> Heart Rate Variability (HRV), Resting Heart Rate, Sleep
              stages, and Sleep quality.
            </li>
            <li>
              <strong>Check-ins:</strong> How you feel, fatigue, soreness, illness, injury and the
              notes you write.
            </li>
            <li><strong>Nutrition:</strong> Meals, drinks and the energy and nutrients in them.</li>
          </ul>
        </div>

        <div>
          <h3>C. Content You Send Us</h3>
          <p>
            Messages to the AI coach, photos you attach (for example of a meal), voice recordings
            you dictate, and support requests. We turn a voice recording into text and do not store
            the recording on our servers.
          </p>
        </div>

        <div>
          <h3>D. Technical & Usage Data</h3>
          <p>
            Device information, IP address, browser type, interaction logs with our AI chat
            interface, crash and error reports, usage statistics, and a push token if you allow
            notifications in the mobile app.
          </p>
        </div>
      </div>
    </div>

    <div>
      <h2>3. How We Use Your Data</h2>
      <p>We use your data for specific, limited purposes:</p>

      <div class="mb-6 overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th scope="col">Purpose</th>
              <th scope="col">Data Types Used</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Provide Coaching Services</td>
              <td>Health & Biometric Data, Content You Send Us, Account Data</td>
            </tr>
            <tr>
              <td>Account Management</td>
              <td>Account Data</td>
            </tr>
            <tr>
              <td>Service Improvement</td>
              <td>Technical & Usage Data, chats with the AI coach (see Quality Review)</td>
            </tr>
            <tr>
              <td>Security & Compliance</td>
              <td>Usage Data, Account Data</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p>
        <strong>AI Analysis:</strong> We send the data that is needed for a coaching task to the
        Google Gemini API, which is run by Google, or to Azure OpenAI, which is run by Microsoft.
        Which of them we use depends on the task. This can include workouts, health data, check-ins,
        nutrition, goals, profile details, chat messages, photos and voice recordings. The service
        returns the recommendation, analysis, plan, reply or transcript.
      </p>
      <p>
        <strong>No Training on Your Data:</strong> We use the paid Gemini API. Under its terms,
        Google does not use the data we send, or the answers, to improve its products. Google keeps
        them for a limited time to detect misuse and to meet legal obligations. Under Microsoft's
        terms, the data we send and the answers are not used to train AI models or to improve
        products, and OpenAI does not receive them. Microsoft processes them in the European Union.
        We don't ask Microsoft to store answers. If its systems suspect misuse, Microsoft can store
        the messages concerned and authorized Microsoft employees can read them.
      </p>
      <p id="quality-review">
        <strong>Quality Review:</strong> To find unsafe, wrong or failed answers of the AI coach and
        to fix them, we review a selection of chats with the help of Claude, an AI service of
        Anthropic. A chat can include what you wrote about your health. Before a chat is reviewed,
        we remove your name, email address and account details as far as we can recognize them.
        Names of other people that you mention can remain. We don't use the review to make decisions
        about you. We leave out your chats if you turn off AI data sharing in the mobile app (More,
        Settings, AI data sharing) or write to support@coachwatts.com.
      </p>
    </div>

    <div>
      <h2>4. Legal Basis for Processing</h2>
      <p>We process your personal information based on the following legal grounds:</p>
      <ul>
        <li>
          <strong>Contractual Necessity:</strong> To create your account and deliver the services
          you requested.
        </li>
        <li>
          <strong>Explicit Consent:</strong> We obtain your explicit consent before collecting and
          processing your Sensitive Health Data. You may withdraw this consent at any time:
          disconnect a data source in the settings, turn off access to Apple Health or Health
          Connect on your phone, turn off AI data sharing in the mobile app (More, Settings, AI data
          sharing), or delete your account. After you turn off AI data sharing, automatic AI
          analyses stop. If you start an AI feature on the website yourself, the data it needs is
          still sent.
        </li>
        <li>
          <strong>Legitimate Interests:</strong> To improve our services, ensure security, and
          detect fraud.
        </li>
      </ul>
    </div>

    <div>
      <h2>5. Sharing and Disclosure</h2>
      <p>
        We do not sell your personal data. We disclose data only to the following trusted processors
        who assist in operating our Service:
      </p>
      <ul>
        <li><strong>Hosting:</strong> NewPush Europe Kft., Hungary (servers and database).</li>
        <li><strong>Network Security and Delivery:</strong> Cloudflare.</li>
        <li><strong>AI Processing:</strong> Google (Gemini API) and Microsoft (Azure OpenAI).</li>
        <li>
          <strong>Quality Review of AI Chats:</strong> Anthropic (Claude). It receives selected
          chats without your name, email address and account details.
        </li>
        <li>
          <strong>File Storage:</strong> Google Cloud Storage (photos and other files you upload).
        </li>
        <li><strong>Payments:</strong> Stripe, and RevenueCat to manage subscriptions.</li>
        <li><strong>Email:</strong> Resend.</li>
        <li>
          <strong>Push Notifications:</strong> Expo, which passes them on to Apple and Google.
        </li>
        <li>
          <strong>Error Reports:</strong> Sentry. It records how a page behaved during a visit only
          if you accept this in the cookie banner.
        </li>
        <li>
          <strong>Usage Statistics:</strong> Google Analytics, on the website only if you accept
          this in the cookie banner. See our <NuxtLink to="/cookies">Cookie Policy</NuxtLink>.
        </li>
        <li>
          <strong>Legal Obligations:</strong> We may disclose data if required by law, subpoena, or
          to protect the safety of any person.
        </li>
      </ul>
      <p>
        <strong>Sharing you choose:</strong> Your data also goes to others when you ask for it.
        Examples are a coach or team you join, a link you share, or a service you connect, such as
        Garmin, Intervals.icu or Telegram. Their own privacy policies apply to what they receive.
      </p>
      <p>
        <strong>API Limited Use Disclosure:</strong> Our use and transfer of information received
        from Google APIs (e.g., Health Connect) to any other app will adhere to the
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank"
          >Google API Services User Data Policy</a
        >, including the Limited Use requirements.
      </p>
    </div>

    <div>
      <h2>6. International Data Transfers</h2>
      <p>Watt Mind Kft. is located in Hungary (European Union).</p>
      <p>
        <strong>Data Storage:</strong> While we are headquartered in the EU, some of the providers
        named above, such as Google, Microsoft and Anthropic, may process data in the United States
        or other regions. We ensure that such transfers are protected by standard contractual
        clauses (SCCs) or other legally recognized transfer mechanisms to ensure a level of data
        protection equivalent to that in the EU.
      </p>
    </div>

    <div>
      <h2>7. Data Retention & Deletion</h2>
      <p>
        <strong>Retention:</strong> We retain your Health Data only as long as you maintain an
        active account to build longitudinal training history.
      </p>
      <p>
        <strong>Deletion:</strong> You can request account deletion at any time via the "Danger
        Zone" in the website settings or in the mobile app (More, Settings, Delete account). Upon
        request, all personal data is permanently purged from our active databases within 30 days.
      </p>
    </div>

    <div>
      <h2>8. Your Rights (GDPR)</h2>
      <p>Under the GDPR, you have the following rights regarding your personal data:</p>
      <ul>
        <li>
          <strong>Right to Access:</strong> Know what data we hold about you and receive a copy.
        </li>
        <li><strong>Right to Correction:</strong> Fix inaccurate or incomplete personal data.</li>
        <li>
          <strong>Right to Deletion:</strong> Request full deletion of your data ("Right to be
          Forgotten").
        </li>
        <li>
          <strong>Right to Portability:</strong> Receive your data in a structured, machine-readable
          format.
        </li>
        <li>
          <strong>Right to Restrict Processing:</strong> Request that we limit how we use your data.
        </li>
        <li>
          <strong>Right to Object:</strong> Object to our processing of your data based on
          legitimate interests.
        </li>
        <li>
          <strong>Right to Withdraw Consent:</strong> Stop the processing of your Health Data at any
          time.
        </li>
      </ul>
      <p>To exercise these rights, please contact us at support@coachwatts.com.</p>

      <h3>Supervisory Authority</h3>
      <p>
        If you believe we have not processed your data in accordance with GDPR, you have the right
        to lodge a complaint with your local data protection authority. In Hungary, this is:
      </p>
      <p>
        Nemzeti Adatvédelmi és Információszabadság Hatóság (NAIH)<br />
        H-1055 Budapest, Falk Miksa utca 9-11.<br />
        <a href="https://naih.hu" target="_blank">https://naih.hu</a>
      </p>
    </div>

    <div>
      <h2>9. Children</h2>
      <p>
        Our Service is not intended for individuals under the age of 18. We do not knowingly collect
        personal information from children.
      </p>
    </div>

    <div>
      <h2>10. Changes to This Policy</h2>
      <p>
        We reserve the right to modify this policy. If we make material changes to how we handle
        your Health Data, we will notify you via email or in-app alert.
      </p>
    </div>

    <div>
      <h2>11. Contact Us</h2>
      <p>If you have any questions about this Privacy Policy or our data practices:</p>
      <div class="address border-l-4 border-default pl-4">
        <p><strong>Watt Mind Kft.</strong></p>
        <p>2100 Gödöllő, Babati utca 26.</p>
        <p>Hungary</p>
        <p>
          Email:
          <a href="mailto:support@coachwatts.com">support@coachwatts.com</a>
        </p>
      </div>
    </div>
  </DocsReadingPage>
</template>

<script setup lang="ts">
  definePageMeta({
    layout: 'public',
    auth: false
  })

  useHead({
    title: 'Privacy Policy',
    meta: [
      {
        name: 'description',
        content:
          'Coach Watts Privacy Policy. How Watt Mind Kft. collects, uses, and protects your personal fitness and health data.'
      }
    ]
  })
</script>
