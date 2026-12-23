#!/usr/bin/env node
// Checks a finished release build: what it asks the phone for, how it may connect, and that no
// development code or test address is in it. usage: check-app.mjs <app-release.apk | pryv.app>
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const app = process.argv[2];
const run = (command, ...args) => execFileSync(command, args, { maxBuffer: 1 << 28 });
const problems = [];
const only = (what, found, allowed) => {
  console.log(`${what}: ${found.join(', ')}`);
  for (const item of found) if (!allowed.some((entry) => (entry instanceof RegExp ? entry.test(item) : entry === item))) problems.push(`${what}: ${item}`);
};

let bundle;
if (app.endsWith('.apk')) {
  const tools = path.join(process.env.ANDROID_HOME, 'build-tools', '35.0.0');
  const manifest = run(path.join(tools, 'aapt2'), 'dump', 'xmltree', '--file', 'AndroidManifest.xml', app).toString();
  const permissions = run(path.join(tools, 'aapt2'), 'dump', 'permissions', app).toString();
  only('permissions', [...permissions.matchAll(/^uses-permission: name='(?:android\.permission\.)?([^']+)'/gm)].map((match) => match[1]), [
    'INTERNET', 'ACCESS_NETWORK_STATE',
    'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', // dictation
    'VIBRATE', // haptics
    // Granted without a question, declared by packages that the app uses for something else.
    'ACCESS_WIFI_STATE', 'CHANGE_NETWORK_STATE', 'WAKE_LOCK', 'USE_BIOMETRIC', 'USE_FINGERPRINT', 'READ_APP_BADGE',
    /\.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION$/, /^com\.google\.android\.(c2dm|finsky)\.permission\./, /badge|launcher/i,
  ]);
  only('settings', [...manifest.matchAll(/:(usesCleartextTraffic|networkSecurityConfig|debuggable|testOnly)\(\w+\)=(\S+)/g)].map((match) => `${match[1]}=${match[2]}`), [/=false$/]);
  if (/devlauncher|devmenu/i.test(manifest)) problems.push('the development menu is in the manifest');
  bundle = run('unzip', '-p', app, 'assets/index.android.bundle');
} else {
  const plist = JSON.parse(run('plutil', '-convert', 'json', '-o', '-', path.join(app, 'Info.plist')));
  only('permissions', Object.keys(plist).filter((key) => key.endsWith('UsageDescription')), ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription']);
  only('transport security', Object.entries(plist.NSAppTransportSecurity ?? {}).map(([key, value]) => `${key}=${JSON.stringify(value)}`), [/=false$/]);
  only('bundles', readdirSync(app).filter((name) => name.endsWith('.bundle') || name === 'ip.txt'), [/^(?!EXDev|ip)/]);
  bundle = readFileSync(path.join(app, 'main.jsbundle'));
}
if (bundle.readBigUInt64LE(0) !== 0x1f1903c103bc1fc6n) problems.push('the JavaScript is not compiled by Hermes');
for (const text of ['Development self-test', 'Dev TEE: ', 'TEST attestation root in use', '://10.0.2.2', '://127.0.0.1', 'example.com']) {
  if (bundle.includes(text)) problems.push(`the JavaScript holds "${text}"`);
}
if (problems.length) {
  console.error(`Not expected in a release:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('The finished app asks for nothing else and holds no development code.');
