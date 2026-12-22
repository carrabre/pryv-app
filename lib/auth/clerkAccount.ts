import { clerk, clerkPublishableKey, signOutOfClerk } from './clerk';
import { clerkAccountAddress, issuerFromPublishableKey } from './clerkConfig';
import { forgetDeviceSigner, loadDeviceSigner } from './deviceSigner';

export type PryvAccount = {
  /** Address-shaped identifier of the Clerk user. It is not a wallet and has no private key. */
  address: string;
  /** Signs a TEE request message: the device signature, a dot, then the Clerk session token. */
  signMessage: (input: { message: string }) => Promise<string>;
};

// The Clerk session token carries this user metadata field as its `pryv_dk` claim. Tokens have a size
// limit, so the oldest device drops out past ten; it enrolls again the next time it signs.
const DEVICES_FIELD = 'pryv_devices';
const MAX_DEVICES = 10;

const issuer = issuerFromPublishableKey(clerkPublishableKey);

function enrolledDevices(): string[] {
  const devices = clerk.user?.unsafeMetadata[DEVICES_FIELD];
  return Array.isArray(devices) ? devices.filter((device): device is string => typeof device === 'string') : [];
}

/** Whether the token lists this device. A token that cannot be read, or has no list, counts as yes. */
function tokenListsDevice(token: string, address: string) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const devices = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).pryv_dk;
    return !Array.isArray(devices) || devices.includes(address);
  } catch {
    return true;
  }
}

let enrolling: Promise<void> | null = null;

async function enroll(address: string) {
  enrolling ??= (async () => {
    await clerk.user?.reload(); // another device may have enrolled since this copy was loaded
    const devices = enrolledDevices();
    if (!devices.includes(address)) {
      await clerk.user?.update({
        unsafeMetadata: { ...clerk.user.unsafeMetadata, [DEVICES_FIELD]: [...devices, address].slice(-MAX_DEVICES) },
      });
    }
    await clerk.session?.getToken({ skipCache: true }); // the cached token predates the enrollment
  })().finally(() => {
    enrolling = null;
  });
  await enrolling;
}

export function accountForUser(userId: string): PryvAccount {
  return {
    address: clerkAccountAddress(issuer, userId),
    async signMessage({ message }) {
      const signer = await loadDeviceSigner();
      if (clerk.user?.id !== userId) throw new Error('Your session ended. Sign in again.');
      if (!enrolledDevices().includes(signer.address)) await enroll(signer.address);
      let token = await clerk.session?.getToken();
      // Ten newer sign-ins push this device out of the list, and its cached user does not show it.
      if (token && !tokenListsDevice(token, signer.address)) {
        await enroll(signer.address);
        token = await clerk.session?.getToken();
      }
      if (!token || clerk.user?.id !== userId) throw new Error('Your session ended. Sign in again.');
      return `${signer.sign(message)}.${token}`;
    },
  };
}

/** Removes this device's key from the account, ends the session and deletes the key. */
export async function signOutAccount() {
  if (clerk.user) {
    // Best effort, also when the stored key cannot be read: without the deleted key and the ended
    // session the entry authorizes nothing.
    try {
      const { address } = await loadDeviceSigner();
      const devices = enrolledDevices();
      if (devices.includes(address)) {
        await clerk.user.update({
          unsafeMetadata: { ...clerk.user.unsafeMetadata, [DEVICES_FIELD]: devices.filter((device) => device !== address) },
        });
      }
    } catch {}
  }
  await signOutOfClerk();
  await forgetDeviceSigner();
}

/** Deletes the Clerk sign-in record. Clerk refuses unless the user signed in recently. */
export async function deleteSignInRecord() {
  await clerk.user?.delete();
}
