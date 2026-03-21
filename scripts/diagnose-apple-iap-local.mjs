#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const envPath = path.join(repoRoot, '.env');

function readEnvValue(key) {
  if (!fs.existsSync(envPath)) {
    return undefined;
  }

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) {
      continue;
    }
    const envKey = line.slice(0, eqIndex).trim();
    if (envKey !== key) {
      continue;
    }
    return line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
  }

  return undefined;
}

function normalizeBaseUrl(url) {
  return url.replace(/\/+$/, '');
}

async function requestJson(label, input, init) {
  const startedAt = Date.now();
  const response = await fetch(input, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(5000),
  });

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  let json = null;

  if (contentType.includes('application/json')) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  return {
    label,
    ok: response.ok,
    status: response.status,
    durationMs: Date.now() - startedAt,
    body: json ?? text,
  };
}

function printResult(result) {
  console.log(`\n[${result.label}] HTTP ${result.status} in ${result.durationMs}ms`);
  if (typeof result.body === 'string') {
    console.log(result.body);
    return;
  }
  console.log(JSON.stringify(result.body, null, 2));
}

function classify(results) {
  const verify = results.find((entry) => entry.label === 'apple_iap_verify');
  const subscriptionStatus = results.find(
    (entry) => entry.label === 'subscription_status_action_subscription_status'
  );
  const staleSubscriptionStatus = results.find(
    (entry) => entry.label === 'subscription_status_action_subscription_status_read'
  );

  if (
    verify?.status === 503 &&
    typeof verify.body === 'object' &&
    verify.body &&
    String(verify.body.error ?? '').includes('Apple IAP not enabled')
  ) {
    return 'Backend Apple IAP disabled on local 5002';
  }

  if (
    subscriptionStatus?.status === 403 &&
    typeof subscriptionStatus.body === 'object' &&
    subscriptionStatus.body &&
    String(subscriptionStatus.body.code ?? '') === 'SIGNATURE_INVALID' &&
    staleSubscriptionStatus?.status === 403 &&
    typeof staleSubscriptionStatus.body === 'object' &&
    staleSubscriptionStatus.body &&
    String(staleSubscriptionStatus.body.code ?? '') === 'ACTION_MISMATCH'
  ) {
    return 'Backend accepts action=subscription_status but rejects action=subscription_status_read';
  }

  return 'No definitive Apple IAP classification from endpoint probes';
}

async function main() {
  const envBaseUrl = readEnvValue('EXPO_PUBLIC_TEE_ENCLAVE_URL');
  if (!envBaseUrl) {
    throw new Error('EXPO_PUBLIC_TEE_ENCLAVE_URL is missing from .env');
  }

  const baseUrl = normalizeBaseUrl(envBaseUrl);
  const nowIso = new Date().toISOString();
  const nonceSuffix = Date.now().toString(36);
  console.log(`Apple IAP local diagnosis target: ${baseUrl}`);

  if (baseUrl !== 'http://127.0.0.1:5002') {
    console.log(
      `Warning: this script is optimized for the local 5002 investigation, but .env points to ${baseUrl}`
    );
  }

  const results = [];

  results.push(
    await requestJson(
      'user_hash',
      `${baseUrl}/user-hash?walletAddress=test&message=${encodeURIComponent(
        `Pryv TEE | action=user_hash | nonce=diag-user-hash-${nonceSuffix} | ts=${nowIso}`
      )}&signature=test`
    )
  );

  results.push(
    await requestJson(
      'subscription_status_action_subscription_status',
      `${baseUrl}/subscription-status?userId=test&walletAddress=test&message=${encodeURIComponent(
        `Pryv TEE | action=subscription_status | nonce=diag-subscription-status-${nonceSuffix} | ts=${nowIso}`
      )}&signature=test`
    )
  );

  results.push(
    await requestJson(
      'subscription_status_action_subscription_status_read',
      `${baseUrl}/subscription-status?userId=test&walletAddress=test&message=${encodeURIComponent(
        `Pryv TEE | action=subscription_status_read | nonce=diag-subscription-status-read-${nonceSuffix} | ts=${nowIso}`
      )}&signature=test`
    )
  );

  results.push(
    await requestJson(`${'apple_iap_verify'}`, `${baseUrl}/apple-iap/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId: 'test',
        walletAddress: 'test',
        authMessage: `Pryv TEE | action=apple_iap_verify | nonce=diag-apple-verify-${nonceSuffix} | ts=${nowIso}`,
        signature: 'test',
        signedTransaction: 'a.b.c',
        productId: 'pryv.pro',
        environment: 'Sandbox',
      }),
    })
  );

  for (const result of results) {
    printResult(result);
  }

  console.log(`\nClassification: ${classify(results)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
