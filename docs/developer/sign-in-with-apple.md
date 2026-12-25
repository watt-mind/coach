# Sign in with Apple (IdP)

Coach Watts uses **Sign in with Apple** on the Auth.js login surfaces (`/oauth/login`, `/login`, `/join`) so the official mobile companion satisfies [App Store Guideline 4.8](https://developer.apple.com/app-store/review/guidelines/#login-services) when Google is also offered.

Mobile still uses OAuth 2.0 + PKCE against Coach Watts; SIWA runs in the **system browser** on the IdP page (same pattern as Google).

## Apple Developer setup (Watt Mind team)

1. **Identifiers → App IDs → `com.coachwatts.app`**  
   Enable **Sign In with Apple**.

2. **Identifiers → Services IDs → Create** — registered **`com.coachwatts.web`** (Coach Watts Web Auth)
   - Enable **Sign In with Apple** → Configure
   - Primary App ID: `com.coachwatts.app`
   - Domains: `coachwatts.com`
   - Return URL (Auth.js): `https://coachwatts.com/api/auth/callback/apple`
   - Note: Apple requires `https://` return URLs; local Auth.js Apple smoke uses production callback or a TLS tunnel.

3. **Keys → Create** (Sign in with Apple) — registered **Coach Watts Sign in with Apple**
   - Primary App ID: `com.coachwatts.app` (Services ID grouped)
   - **Key ID:** `4T63PU845X` · **Team ID:** `42K8S6866N`
   - Download the `.p8` once; store in the password manager — never commit

## Environment variables

Set on the hosted coach-wattz deploy (never commit the private key):

| Variable                            | Value                                            |
| ----------------------------------- | ------------------------------------------------ |
| `APPLE_ID`                          | Services ID (e.g. `com.coachwatts.web`)          |
| `APPLE_TEAM_ID`                     | `42K8S6866N`                                     |
| `APPLE_KEY_ID`                      | Key ID from step 3                               |
| `APPLE_PRIVATE_KEY`                 | Full PEM, `\n` escaped in single-line env stores |
| `APPLE_CLIENT_SECRET`               | Optional: pre-built JWT instead of key material  |
| `NUXT_PUBLIC_APPLE_SIGN_IN_ENABLED` | Optional `true` to force-show the button         |

When configured, `runtimeConfig.public.appleSignInEnabled` becomes true and the Apple button appears. The Auth.js client secret JWT is generated at process start via `server/utils/apple-client-secret.ts`.

`NUXT_AUTH_ORIGIN` must remain `https://coachwatts.com/api/auth` in production so the callback path matches Apple’s Return URL.

## PKCE / form_post cookies

Apple’s web flow posts the authorization code back (`response_mode=form_post`). Auth.js stores the PKCE `code_verifier` in a cookie; with the default `SameSite=Lax`, browsers do not attach that cookie on Apple’s cross-site POST, and the callback fails with `PKCE code_verifier cookie was missing` (surface error: “Try signing in with a different account.”).

`server/api/auth/[...].ts` overrides `cookies.pkceCodeVerifier` to `SameSite=None; Secure` so the verifier survives the Apple callback.

## Account linking

Stable identity is Apple `sub` on the `Account` row. Returning sign-ins may omit email; a synthetic `…@apple.coachwatts.com` email is only used when Apple does not return one (first-login Hide My Email still provides a relay address).

All four providers set `allowDangerousEmailAccountLinking: true`, and the `signIn` callback decides whether a provider account may be linked (`server/utils/auth-account-linking.ts`). An account that is already linked signs in as usual. For a provider account without an `Account` row, the first rule that matches applies:

1. The sign-in was started with **Link Account** in the settings from the session the browser still has: the provider is linked to the signed-in user. Every other sign-in starts its own session.
2. No user has the email: a new account is created.
3. The user with that email is deactivated: sign-in ends with the deactivated message.
4. That user already connected the same provider account in settings (`Integration` row), and `User.signInMethodsResetAt` is empty: it is linked.
5. The provider confirms the email: it is linked. Google needs `email_verified` to be true, Apple is accepted unless `email_verified` is explicitly false. Strava and Intervals.icu give no confirmation.
6. Otherwise nothing is linked, and `/login?error=OAuthAccountNotLinked` asks the person to use their earlier method and connect the provider in settings.

`User.emailOwnershipConfirmed` records whether a provider confirmed the account's email (null for accounts from before this was recorded). When rule 5 links a provider to an account whose email was known to be unconfirmed, the account's sessions, app tokens and API keys end, and its earlier sign-in methods get `Account.confirmationRequiredAt`: they are refused until the person, signed in with the new method, connects them again in settings. Access that others have to the account's data ends as well: its coaches, its team memberships as an athlete, its athlete group memberships, pending coaching invites and requests, and all share links. Athletes the user coaches, staff roles in teams, developer apps and the public profile stay. The reset also sets `User.signInMethodsResetAt`, which stays: from then on an `Integration` row keeps syncing data but does not link a sign-in (rule 4), also after a disconnect removed the `Account` row. The user gets one notification naming what to renew. Accounts with an unknown state keep all their methods.

### Linking Apple from the settings

The session cookie is `SameSite=Lax`, so Apple's cross-site POST arrives without it, and rule 1 cannot apply. **Link Account** for Apple has its own path in `server/utils/apple-account-link.ts`:

1. `POST /api/auth/signin/apple` with `link=true` adds a random `state` to the Apple address, stores it as a `VerificationToken` for the user (10 minutes), and sets the cookie `coachwatts.link-apple`. The cookie is signed, `SameSite=None; Secure; HttpOnly`, and only sent to `/api/auth/callback/apple`. It holds the user ID, the `state`, the expiry time and a fingerprint of the session.
2. A callback with a `state` belongs to such a link and never signs anyone in. The cookie must have a valid signature and the same `state`, and the stored token is deleted at first use. A normal Apple sign-in has no `state`, and its callback does not read the cookie. Without the request context the two cannot be told apart, so the callback is refused.
3. After Apple confirmed the login, the session from step 1 must still be open, see below. An Apple account of another user is refused. One of the same user that has to be connected again (`confirmationRequiredAt`) is confirmed; otherwise an `Account` row is added.
4. The browser returns to `/profile/settings?login_link=<result>`, which shows the result.

For every provider, a login is linked or connected again from a session in one transaction that first locks the user row and then looks up that session (`changeLoginsFrom`). When the session ended in the meantime, also through a reset that runs at the same moment, nothing is linked.

Nobody can link a login while they act as someone else (a coach acting as an athlete, or an admin impersonating a user). This applies to every provider.

After a change here, check on production, since Apple does not accept local return addresses:

1. Sign in with Google, open `/profile/settings`, and press **Link Account** next to Apple under **Login Methods**. Expect to return to the settings with a success message, still signed in to the same account, and with Apple shown as active.
2. Sign out and sign in with Apple. Expect the same account, also when the Apple address differs (Hide My Email).
3. Sign in to a second account and link the same Apple account. Expect the message that it belongs to another account, and no change.
4. Start linking and cancel at Apple. Expect the settings without a change.
5. In a private window, sign in with Apple as usual, and once from the mobile app.
6. As a coach acting as an athlete, press **Link Account**. Expect a message instead of the Apple page.

Disconnecting Intervals.icu in settings keeps its `Account` row when it is the user's only sign-in method.

## App Review

There is **no** Coach Watts-native password. ASC Sign-In Information should hold a **dedicated Google** (or Apple ID) demo account. Notes must say: Safari → Sign in with Apple or Google → return via `coachwatts://oauth/callback`.

### Failure and cancellation smoke

Before a mobile store submission, verify all of these against the hosted IdP:

1. New Apple identity creates an account and returns to the mobile callback.
2. Returning Apple identity reaches the same Coach Watts user when Apple omits name/email.
3. Hide My Email creates a relay identity that can sign in again.
4. Cancelling the Apple sheet returns to `/oauth/login` with safe retry/alternate-provider copy.
5. Cancelling `/oauth/login` itself returns `error=access_denied` plus the original OAuth `state` to the registered mobile redirect.
6. A provider callback failure shows safe recovery copy and does not expose Auth.js or Apple configuration details.

The mobile and hosted UI may record only stable stages/error codes. Never log the provider response, email, authorization code, OAuth state, PKCE challenge/verifier, access token, refresh token, or the full callback URL.
