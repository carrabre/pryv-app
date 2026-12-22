#!/usr/bin/env node
// Fails on every high or critical advisory in the packages of a release build, except those accepted
// below: npm audit itself has no list of exceptions. An exception names its advisories, says why they
// cannot do harm here, and ends on a date. After that they count again until someone has looked at them.
// All of them can go with the next Expo SDK, which brings newer build tools.
// By hand: node scripts/check-advisories.mjs [saved output of `npm audit --omit=dev --json`] [date]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ACCEPTED = [
  {
    package: 'tar',
    until: '2027-03-31',
    reason:
      'Expo CLI unpacks only what Expo publishes, the project template of `expo prebuild`, on the machine that builds the app. ' +
      'tar 8, which has the fixes, no longer offers the stream that Expo CLI 0.24 writes to.',
    advisories: [
      'GHSA-25mm-r35j-6hgm', 'GHSA-343g-5v7x-x325', 'GHSA-3wwj-8j6r-q339', 'GHSA-4pf9-5fpx-xmr6', 'GHSA-5qxq-cgm8-6j7r',
      'GHSA-6wwr-g865-f46r', 'GHSA-72fp-85cc-g945', 'GHSA-7c32-79xj-j3jp', 'GHSA-9239-v992-p74f', 'GHSA-98v3-7xjr-fg83',
      'GHSA-9hmx-4f52-v64x', 'GHSA-ffhw-4r4q-5cwv', 'GHSA-gvrf-jx37-rjv5', 'GHSA-hqgx-p3r3-2cfg', 'GHSA-jmj2-9c5q-vw73',
      'GHSA-mhqm-9wj8-w7r4', 'GHSA-mpg7-vg3p-wc3m', 'GHSA-qv2w-fc3h-pm27', 'GHSA-rgjp-p5j7-w36x', 'GHSA-wpwg-r92p-fjjh',
      'GHSA-xm6h-2993-3ch9',
    ],
  },
  {
    package: 'image-size',
    until: '2027-03-31',
    reason:
      'A crafted picture can hang Metro, which reads only the pictures of this repository and its packages, while it bundles the app. ' +
      'Metro 0.82 calls image-size 1, which has no fix, and cannot call image-size 2.',
    advisories: ['GHSA-5p2g-fcmc-qvqq', 'GHSA-w3rx-r6r6-pgpr'],
  },
  {
    package: 'plist',
    until: '2027-03-31',
    reason: 'The flaw is in the parser for binary property lists, which plist 3 does not have. `expo prebuild` needs plist 3.',
    advisories: ['GHSA-rwwr-mcmf-whxp'],
  },
  {
    package: 'decode-uri-component',
    until: '2027-03-31',
    reason:
      "Only query-string's parse() uses it, and nothing calls that: expo-router 5 reads links with its own parser. " +
      'query-string 7 cannot load the fixed release, and expo-router 5 cannot be bundled without query-string.',
    advisories: ['GHSA-qr28-fpjm-wq7f'],
  },
  {
    package: 'domutils',
    until: '2027-03-31',
    reason: 'Only react-native-svg/css uses it, which the app does not import. There is no fix for domutils 3.',
    advisories: ['GHSA-42h4-gpjh-8xhf', 'GHSA-67qx-9g9r-35qr'],
  },
];

const [file, today = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
const output = file
  ? readFileSync(file, 'utf8')
  : spawnSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8', maxBuffer: 2 ** 26 }).stdout;
const { vulnerabilities, message } = JSON.parse(output);
if (!vulnerabilities) throw new Error(`npm audit gave no report: ${message}`);

const reported = Object.values(vulnerabilities)
  .flatMap(({ via }) => via)
  .filter((advisory) => ['high', 'critical'].includes(advisory.severity))
  .map((advisory) => ({ ...advisory, id: advisory.url.split('/').pop() }));
const isReported = (name) => (id) => reported.some((advisory) => advisory.name === name && advisory.id === id);
const accepted = ACCEPTED.filter(({ until }) => today <= until);
const open = reported.filter(({ name, id }) => !accepted.some((entry) => entry.package === name && entry.advisories.includes(id)));

for (const { package: name, advisories, until, reason } of accepted) {
  console.log(`Accepted until ${until}: ${name} (${advisories.filter(isReported(name)).length} reported). ${reason}`);
}
for (const { name, severity, range, title, url } of open) console.error(`${severity}: ${name} ${range}: ${title} ${url}`);
console.log(`${open.length} high or critical advisories to fix.`);
process.exitCode = open.length ? 1 : 0;
