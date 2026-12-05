import { constants } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ServerOptions } from 'node:https';

export function referenceTlsOptions(env: NodeJS.ProcessEnv): ServerOptions | undefined {
  const mode = env.PRYV_TLS_MODE;
  if (mode === undefined && !env.PRYV_TLS_CERT && !env.PRYV_TLS_KEY) return undefined;
  if (mode !== 'hybrid-preferred' && mode !== 'hybrid-only') {
    throw new Error('Set PRYV_TLS_MODE to hybrid-preferred or hybrid-only.');
  }
  if (!env.PRYV_TLS_CERT || !env.PRYV_TLS_KEY) {
    throw new Error('Both PRYV_TLS_CERT and PRYV_TLS_KEY are required.');
  }
  return {
    cert: readFileSync(env.PRYV_TLS_CERT),
    key: readFileSync(env.PRYV_TLS_KEY),
    minVersion: 'TLSv1.3',
    maxVersion: 'TLSv1.3',
    ecdhCurve: mode === 'hybrid-only' ? 'X25519MLKEM768' : 'X25519MLKEM768:X25519',
    honorCipherOrder: true,
    secureOptions: constants.SSL_OP_NO_TICKET,
  };
}
