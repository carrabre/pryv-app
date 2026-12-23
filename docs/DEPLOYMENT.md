# Deployment

This repository builds the app. The server it talks to is
[pryv-tee](https://github.com/carrabre/pryv-tee), which has its own deployment guide. The reference
server in `backend/` is for loopback only and must never be deployed.

## Build a release

1. Deploy a backend that matches this version, before the app. Give it `CLERK_ISSUER` and
   `CLERK_JWT_PUBLIC_KEY` of the production instance.
2. In Clerk, set up the production instance like the development one
   ([sign-in](CONFIGURATION.md#sign-in)), with your own Google and Apple credentials.
3. Set `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_live_…`) in the build platform. It is not in the
   repository. `eas.json` sets the backend address and the Apple environment of each profile.
4. A redistributed app replaces everything that is Pryv's own: the bundle identifier, Expo project and
   owner, API addresses in `eas.json`, and the [links](CONFIGURATION.md#links).
5. Raise `buildNumber` and `versionCode` in `app.json` above the last released ones.
   `npm run bump` does it.
6. Run `npm run check` and build the exact release revision in a clean environment. Use Xcode 26. Apple
   accepts nothing older (since 28 April 2026), and what it builds also starts on iOS 27. An app built with
   Xcode 27 stops at its start there: Apple then demands its scene life cycle, which Expo SDK 53 does not have.
7. Test sign-in, a chat and a purchase with a release build on a real iPhone and a real Android phone.
   On Android, check that sign-in works with your production address. The app reaches only servers with
   hybrid key exchange, and Clerk's had it on 22 December 2026 ([transport](POST_QUANTUM.md#transport)).

Every production iOS and Android build runs the [release gate](CONFIGURATION.md#release-gate). It stops
without an HTTPS backend address or a sign-in key, or with a placeholder.

Do not enable `EXPO_PUBLIC_APPLE_IAP_DEBUG_PANEL`,
`EXPO_PUBLIC_APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW` or
`EXPO_PUBLIC_APPLE_IAP_ALLOW_LOCAL_BACKEND` in a production build.

Apple team IDs, provisioning profiles, sign-in keys and service credentials are
intentionally absent. Supply them through your own build platform rather than
committing them.

## Before existing users get this version

- **Wallet accounts are not linked to Clerk accounts yet.** Existing users would find an empty account
  ([details](CONFIGURATION.md#what-clerk-is-trusted-with)). The owner has to decide what happens to them.
- **Older versions of the app stop working** with the new backend, and the app cannot tell users to update.
  Keep the old backend at its address for a while, or announce the change.
- **iPhones before iOS 26** cannot connect to an enclave with the default `strict` TLS profile
  ([transport](POST_QUANTUM.md#transport)).

## Billing

| Platform | Plans are sold through | Switch |
| --- | --- | --- |
| iPhone | Apple's in-app purchase | `EXPO_PUBLIC_APPLE_IAP_ENABLED` |
| Android and browser | Stripe's checkout page, opened in a browser window | `EXPO_PUBLIC_STRIPE_CHECKOUT_ENABLED` |

**Android uses Stripe today, and it is on unless a build switches it off.** The app does not use Google Play
billing. Google Play requires its own billing for digital subscriptions by default, with exceptions
for some countries that change and come with conditions
([Google's explanation](https://support.google.com/googleplay/android-developer/answer/10281818)). The
owner must check the current rules before a Play release. With
`EXPO_PUBLIC_STRIPE_CHECKOUT_ENABLED=false` the Android app offers no plan.

Deleting an account does not cancel a subscription. The app says so before it deletes.

## Store texts and forms

The texts for both stores are in `store/`. They describe what the app does: several models, streamed
answers, images and PDFs, optional web search, and sign-in with an email code, Google or Apple. Keep it that
way: no wallet sign-in, and no promise that personal data never reaches a model, because redaction
[can miss some](../README.md#privacy-and-security-limits).

### Facts for the privacy forms

Google's Data safety form and Apple's App Privacy answers ask what leaves the phone. From the code:

| Data | Where it goes |
| --- | --- |
| Email address, and what Google or Apple passes on at sign-in, such as a name | Clerk. Stripe too, if the user buys a plan there |
| Account ID, address of the device's signing key | Clerk and the backend |
| Questions, images, PDFs and tables | The backend, in the original. After redaction the provider of the chosen model: OpenAI, Anthropic, Google or xAI |
| Saved chats | The backend and its storage provider, encrypted with a key they do not have |
| Purchases and plan | Apple or Stripe, and the backend |
| Use of the plan: requests per model and their cost | The backend |
| IP address | Every server above, and Hugging Face for the download of the voice model |
| Speech | Stays on the phone. The text it becomes is a question like any other |

The app has no advertising, analytics or crash service, reads no location or contacts, and registers for no
push notifications. Release builds send everything over HTTPS. Users can delete their account in the app,
under Account.

### Answers only the owner can give

- [ ] **Sharing.** Do the contracts with Clerk, the storage provider and each model provider make them service
      providers that act only on Pryv's instructions? If not, the forms must say that data is shared.
- [ ] **Retention.** How long do the backend, the storage provider and each model provider keep questions, files,
      account records and purchase records? "Processed only in memory" may be claimed only if that holds
      for all of them.
- [ ] **Deletion.** Google asks for a web address where people can request deletion without the app. There is
      none yet. Which records stay after a deletion, and why?
- [ ] **Purpose** of each kind of data, and whether it is required or optional.
- [ ] **Apple's privacy manifest.** `ios/pryv/PrivacyInfo.xcprivacy` says that the app collects nothing. That
      contradicts the table above. It has to match the answers in App Store Connect.
- [ ] **Android version.** Since 31 August 2026 Google Play accepts only apps that target Android 16, API 36
      ([rule](https://support.google.com/googleplay/android-developer/answer/11926878)). This app targets
      API 35, as Expo SDK 53 does. API 36 changes the back gesture and the edges of the screen, so raise it
      together with Expo and test both.
- [ ] **Encryption.** `ios/pryv/Info.plist` sets `ITSAppUsesNonExemptEncryption` to `false`, but the app
      encrypts chats, backups and sealed requests with its own code. Check Apple's
      [export rules](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations)
      and whether France needs a declaration.
- [ ] **Reporting answers.** Google requires AI chat apps to let users report offensive answers
      [inside the app](https://support.google.com/googleplay/android-developer/answer/13985936). This app has
      no such button.
- [ ] **Billing on Android,** as described above.
- [ ] **Age rating** and the countries where the app is offered.
