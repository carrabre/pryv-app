#!/usr/bin/env node
// Reads what server.mjs recorded while the app ran, and says whether it is what docs/POST_QUANTUM.md claims.
// usage: node verdict.mjs <android | ios> <folder for results>
import { readFileSync } from 'node:fs';
import path from 'node:path';

const [platform, folder] = process.argv.slice(2);
const HYBRID = 'X25519MLKEM768';
const read = (name) => readFileSync(path.join(folder, `${name}.log`), 'utf8');
const connections = (name) => [...read(name).matchAll(/^tls offered: (.*) \| used: (.*)$/gm)].map(([, offered, used]) => ({ offered: offered.split(' '), used }));
const requests = (name) => read(name).match(/^http .*$/gm) ?? [];
// One list of checks for each run of the self-test. A run ends with its summary.
const selfTests = read('self-test').split(/^self-test on .*$/m).slice(0, -1)
  .map((run) => [...run.matchAll(/^self-test (PASS|FAIL|SKIP) (.*)$/gm)].map(([, result, name]) => ({ passed: result === 'PASS', needsServer: name.startsWith('Dev TEE') })));

let failed = false;
const check = (what, ok) => {
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${what}`);
  failed ||= !ok;
};
const hybrid = [...connections('hybrid'), ...connections('self-test')];
const classical = [...connections('classical'), ...connections('self-test-classical')];

check(`with a server that has it, all ${hybrid.length} connections used ${HYBRID}`, hybrid.length > 0 && hybrid.every(({ used }) => used === HYBRID));
check('the token of the first start came back from the secure store', requests('hybrid').some((line) => line.endsWith('token from the phone: yes')));
if (platform === 'android') {
  check(`no connection offered anything but ${HYBRID}`, [...hybrid, ...classical].every(({ offered }) => offered.join() === HYBRID));
  check(`a server without it was refused ${classical.length} times and got no request`, classical.length > 0 && classical.every(({ used }) => used.startsWith('refused')) && !requests('classical').length);
} else {
  check(`every connection offered ${HYBRID} first`, [...hybrid, ...classical].every(({ offered }) => offered[0] === HYBRID));
  check(`a server without it was used with X25519 in ${classical.length} connections`, classical.length > 0 && classical.every(({ used }) => used === 'X25519'));
}
const passes = (index) => `${selfTests[index]?.filter(({ passed }) => passed).length} of ${selfTests[index]?.length}`;
const complete = (index) => selfTests[index]?.length > 0 && selfTests[index].every(({ passed }) => passed);
const onlyWithoutServer = (index) => selfTests[index]?.length > 0 && selfTests[index].every(({ passed, needsServer }) => passed !== needsServer);
check(`self-test, server with ${HYBRID}: ${passes(0)} passed`, complete(0));
if (platform === 'android') {
  check(`self-test, server without it: ${passes(1)} passed, all that need no server`, onlyWithoutServer(1));
  check(`self-test, plain HTTP: ${passes(2)} passed, all that need no server`, onlyWithoutServer(2));
} else {
  check(`self-test, server without it: ${passes(1)} passed`, complete(1));
}
process.exit(failed ? 1 : 0);
