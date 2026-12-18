import { constants } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ServerOptions } from 'node:https';

export const PQ_TLS13_CIPHERS = 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256';
export const COMPAT_TLS13_CIPHERS = `${PQ_TLS13_CIPHERS}:TLS_AES_128_GCM_SHA256`;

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
    ciphers: mode === 'hybrid-only' ? PQ_TLS13_CIPHERS : COMPAT_TLS13_CIPHERS,
    honorCipherOrder: true,
    secureOptions: constants.SSL_OP_NO_TICKET | constants.SSL_OP_NO_COMPRESSION,
  };
}
