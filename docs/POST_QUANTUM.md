# Post-quantum migration status

This Expo client can offer hybrid TLS key agreement and create a wallet-independent offline archive. Production inference still uses the existing HTTPS path. Wallet authentication and the live V2 archive key derivation still use the existing Ethereum signature scheme. This build makes no claim of verified enclave inference.

## Transport

| Path | Behavior |
| --- | --- |
| Android React Native fetch and XHR | The native build installs Conscrypt 2.10.0 into the React Native OkHttp client, offers X25519MLKEM768 first, then allows classical groups. Certificate validation uses the platform trust manager. Rebuild the app when changing the provider. Expo Go and JavaScript-only updates cannot install it. |
| iOS | React Native uses the platform URL loading stack. Apple documents hybrid key exchange by default on iOS 26. Earlier OS versions and device/network configurations need separate measurements. |
| Web | The browser controls TLS negotiation. |
| Wallet, payment, provider SDKs and upstream inference | These can use separate connections. Each hop needs its own evidence before making a transport claim about it. |

X25519MLKEM768 combines X25519 and ML-KEM-768 for session key agreement. A negotiated classical fallback provides classical protection. Neither a successful HTTPS request, a certificate signature nor the TLS 1.3 version alone identifies the negotiated key exchange.

Use HTTPS for the app API base URL. Development also accepts HTTP on localhost, 127.0.0.1, [::1] and the Android emulator host alias 10.0.2.2. Install a certificate trusted by the test device when using a LAN hostname.

### Exercise the reference listener

Use a Node 24 build linked to OpenSSL 3.5 or newer with X25519MLKEM768 enabled. The fixture generates a temporary certificate and checks the TLS 1.3 ServerHello key share. Run it from the project root.

```sh
npm --prefix backend run test:tls
```

To start the reference backend over HTTPS, supply paths to a local test certificate and its key. Its default bind address is loopback. The mock backend lacks production authorization and belongs on an isolated development system.

```sh
PRYV_TLS_MODE=hybrid-preferred \
PRYV_TLS_CERT=/path/to/localhost-cert.pem \
PRYV_TLS_KEY=/path/to/localhost-key.pem \
npm --prefix backend run dev
```

Use `hybrid-only` to test rejection of classical-only clients. This setting applies to this listener. A reverse proxy that terminates TLS needs its own configuration. Keep the private key in server-side configuration.

## Local retry storage

Native clients seal each account's pending requests, replay payloads and result keys with XChaCha20-Poly1305. The account key and committed snapshot nonce are in SecureStore. Each encrypted file is in the app's private cache, which can be evicted. After an authenticated read-back, the client advances the SecureStore pointer. An interrupted write can be retried. iOS uses a device-only Keychain accessibility class. Android uses the platform Keystore via Expo SecureStore.

On first access, the client migrates unexpired legacy AsyncStorage requests by account. It removes the old entry after verifying the new snapshots. Failed migration leaves the original available for retry. Requests expire seven days after submission and are pruned on access. Explicit logout clears that account's key and queue. The browser keeps the active queue in page memory, so refreshing the page loses local retry state. Historical device backups may still contain data written by older builds.

## Offline recovery

1. With encrypted history synced and the wallet able to sign, open **Account → Create offline recovery backup**. The server must implement the signed indexed export at `/v2/chat-export?inventory=indexed`. An older endpoint can still serve the existing V2 export action.
2. Save the displayed recovery key separately. Choose **Save encrypted file** and select a destination. Each export has its own key. Possession of the key and file grants read access to all chats in that snapshot.
3. On a fresh client, select **Open offline backup** from the loading or connection-error screen, or dismiss sign-in and select it on the home screen. Choose the file and enter the key. Titles and messages are displayed locally. Opening a file does not write to the live account. The file contains the chat metadata and PII map present in the export. Attachments stored separately need their own backup.

The mobile writer uses the offline V3 format shared with the TEE reference. It checks the account, source CIDs, history inventory and revisions, generates a random root and per-document keys, and authenticates the complete result before returning the file. Recovery accepts the mobile hex key and the TEE reference's base64url encoding. The reader also accepts the web client's compact JWE backup. The interoperability test uses public synthetic data.

The existing live archive stays in V2. The legacy-to-V2 migration checks the encrypted copy before activation and retains the legacy source for independent recovery. A V3 backup cannot erase copies of older data or retroactively change the protection of older backups.

## Production release evidence

| Owner | Evidence needed |
| --- | --- |
| Mobile and ingress owners | Use native release builds on the minimum supported and current iOS/Android versions. Exercise real Pryv fetch and streaming calls. Disable session reuse or start a fresh process. Record the negotiated group at the terminating listener, certificate verification, classical fallback on the general endpoint, and handshake failure on the strict endpoint. Avoid logging prompts, keys and auth headers. |
| Enclave and client owners | Publish an approved attestation policy and a versioned protocol binding a fresh client nonce and the live TLS public key to verified Nitro evidence. Test stale/replayed evidence, disallowed measurements, the wrong TLS key and classical-only negotiation. A verified client must stop before sending credentials or prompts if any check fails. |
| Archive and database owners | Provide immutable V3 objects, a conditional active-generation commit, an enforced minimum writer version, idempotent retry, and a restore rehearsal on a clean device. Verify inventory counts and content after interruption, concurrent writes and rollback before switching the production write path. |
| Mobile QA | Test app termination during the two-slot write, background/foreground, locked device, account switching, logout, cache eviction and reinstall. Recover a backup offline on a different device with its separately stored key. |

### References

- [Apple platform security and post-quantum TLS](https://support.apple.com/guide/security/tls-security-sec100a75d12/web)
- [Conscrypt Android 2.10.0](https://central.sonatype.com/artifact/org.conscrypt/conscrypt-android/2.10.0)
- [FIPS 203, Module-Lattice-Based Key-Encapsulation Mechanism](https://csrc.nist.gov/pubs/fips/203/final)
