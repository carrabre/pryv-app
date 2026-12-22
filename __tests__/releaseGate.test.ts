import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

// The release gate (scripts/check-release-bundle.mjs) on small bundles shaped like Metro's output.
const ROOT = path.resolve(__dirname, '..');
const AWS_ROOT_B64 = /AWS_NITRO_ROOT_G1 = fromBase64\(\s*'([^']+)'/.exec(readFileSync(path.join(ROOT, 'lib/sealed/nitro.ts'), 'utf8'))![1];
const SIGNERS = '{"mldsa65":"release-signer","ecdsaP384":"release-signer"}';
const POLICY = '{"v":1,"policy":"release-policy"}';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const dir = mkdtempSync(path.join(tmpdir(), 'release-gate-'));
const pins = path.join(dir, 'pins.json');
writeFileSync(pins, JSON.stringify({ signersSha256: sha256(SIGNERS), policySha256: sha256(POLICY) }));

const IDENTITY = `__d(function(g,r,i,a,m,e,d){var s=e.TEE_ENCLAVE_URL=t("https://api.pryv.ai",!1),k="pk_live_Y2xlcmsucHJ5di5haSQ"?.trim()},9,[]);`;
const BUNDLE = [
  IDENTITY,
  `__d(function(g,r,i,a,m,e,d){Object.defineProperty(e,"__esModule",{value:!0}),e.isVerifiedOnlyBuild=t,e.sealedChannelConfigured=o;function t(){return!0}function o(){return!0}},1,[]);`,
  `__d(function(g,r,i,a,m,e,d){var n=r(d[0]);e.AWS_NITRO_ROOT_G1=void 0;var s=(e.AWS_NITRO_ROOT_G1=(0,n.fromBase64)('${AWS_ROOT_B64}'))},2,[3]);`,
  `__d(function(g,r,i,a,m,e,d){e.fromBase64=function(x){return x}},3,[]);`,
  `__d(function(g,r,i,a,m,e,d){var c=r(d[0]),p=r(d[1]),s=r(d[2]);e.client=(0,p.createSealedClient)({signers:(0,s.parseSigners)(${JSON.stringify(SIGNERS)}),policy:${JSON.stringify(POLICY)},policyStore:null,root:c.AWS_NITRO_ROOT_G1})},4,[2,5,6]);`,
].join('\n');

function gate(bundle: string, withPins = true) {
  const file = path.join(dir, `bundle-${Math.random().toString(16).slice(2)}.js`);
  writeFileSync(file, bundle);
  const env = { ...process.env, EXPO_PUBLIC_PRYV_SEALED_SIGNERS: '', EXPO_PUBLIC_PRYV_SEALED_POLICY: '', PRYV_RELEASE_PINS: '' };
  const result = spawnSync(process.execPath, ['scripts/check-release-bundle.mjs', ...(withPins ? ['--pins', pins] : []), file], { cwd: ROOT, env, encoding: 'utf8' });
  return { status: result.status, failures: result.stdout.split('\n').filter((line) => line.startsWith('FAIL')) };
}

describe('release gate', () => {
  jest.setTimeout(60_000);

  it('passes a bundle that folds the flags, pins the AWS root and matches the pinned signers and policy', () => {
    expect(gate(BUNDLE)).toEqual({ status: 0, failures: [] });
  });

  it('fails a flag folded to false, even when a same-named inner function returns true', () => {
    const folded = BUNDLE.replace('function t(){return!0}', 'function t(){return!1}');
    expect(gate(folded).failures).toEqual(['FAIL  isVerifiedOnlyBuild() folds to true']);
    const shadowed = folded.replace('__d(function(g,r,i,a,m,e,d){Object', '__d(function(g,r,i,a,m,e,d){(function(){function t(){return!0}return t})();Object');
    expect(gate(shadowed).failures).toEqual(['FAIL  isVerifiedOnlyBuild() folds to true']);
    const reassigned = BUNDLE.replace('function o(){return!0}', 'function o(){return!0}o=function(){return!1};');
    expect(gate(reassigned).failures).toEqual(['FAIL  sealedChannelConfigured() folds to true']);
  });

  it('fails a sealed client given another root, even while the AWS root stays in the bundle', () => {
    const other = BUNDLE.replace('root:c.AWS_NITRO_ROOT_G1}', 'root:c.AWS_NITRO_ROOT_G1&&(0,p.fromBase64)("b3RoZXI=")}');
    expect(gate(other).failures).toEqual([expect.stringMatching(/^FAIL {2}every sealed client pins AWS_NITRO_ROOT_G1/)]);
    const swapped = BUNDLE.replace(`('${AWS_ROOT_B64}')`, `('b3RoZXI=')`);
    expect(gate(swapped).failures).toEqual(expect.arrayContaining([expect.stringMatching(/is the AWS Nitro Enclaves Root G1/)]));
    const mutated = `${BUNDLE}\n__d(function(g,r,i,a,m,e,d){var c=r(d[0]);c.AWS_NITRO_ROOT_G1=new Uint8Array(1)},7,[2]);`;
    expect(gate(mutated).failures).toEqual([expect.stringMatching(/is the AWS Nitro Enclaves Root G1, assigned once/)]);
  });

  it('checks the signers and policy against the pins, not its own environment', () => {
    const otherSigners = BUNDLE.replace('release-signer', 'attacker-signer');
    expect(otherSigners).not.toBe(BUNDLE);
    expect(gate(otherSigners).failures).toEqual([expect.stringMatching(/^FAIL {2}the signers match the pinned SHA-256/)]);
    // Without pins and without the release environment, nothing is taken on trust.
    expect(gate(BUNDLE, false).failures).toEqual([
      expect.stringMatching(/EXPO_PUBLIC_PRYV_SEALED_SIGNERS is set in this environment/),
      expect.stringMatching(/EXPO_PUBLIC_PRYV_SEALED_POLICY is set in this environment/),
    ]);
  });

  it('fails self-test code', () => {
    expect(gate(`${BUNDLE}\n__d(function(g,r,i,a,m,e,d){e.name='Dev TEE: attest and verify'},8,[]);`).failures).toEqual([
      'FAIL  no self-test code ("Dev TEE: attest and verify")',
    ]);
  });
});

// metro.config.js with a stand-in for Expo's serializer: what an iOS production build does with a bundle.
function build(code: string, env: Record<string, string> = {}, dev = false) {
  const script = `
    const Module = require('node:module'), load = Module._load;
    Module._load = (name, ...rest) => name === 'expo/metro-config'
      ? { getDefaultConfig: () => ({ resolver: {}, serializer: { customSerializer: async () => process.env.TEST_BUNDLE } }) }
      : load(name, ...rest);
    require('./metro.config.js').serializer.customSerializer('index.js', [], { transformOptions: { platform: 'ios' } }, { dev: ${dev} })
      .then(() => console.log('built'), (error) => console.log(error.message));`;
  const clean = { ...process.env };
  delete clean.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
  delete clean.PRYV_RELEASE_PINS;
  return spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: { ...clean, ...env, TEST_BUNDLE: code }, encoding: 'utf8' }).stdout;
}

it.each(['true', '1', 'TRUE'])('runs in the bundler for every value that makes the app verified-only: %s', (value) => {
  expect(build(IDENTITY, { EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE: value })).toContain('Release gate failed for this verified-only ios bundle');
});

it('refuses release pins without a verified-only build', () => {
  expect(build(IDENTITY, { PRYV_RELEASE_PINS: pins })).toContain('PRYV_RELEASE_PINS is set');
});

it('refuses any production build with a placeholder or without a backend or a sign-in key', () => {
  expect(build(IDENTITY)).toMatch(/Release gate passed for this standard ios bundle[^]*built/);
  expect(build(IDENTITY.replace('https://api.pryv.ai', ''))).toContain('FAIL  the backend address is set');
  expect(build(IDENTITY.replace('t("https://api.pryv.ai",!1)', 't(void 0,!1)'))).toContain('FAIL  the backend address is set');
  expect(build(IDENTITY.replace(/"pk_live_[^"]+"/, 'void 0'))).toContain('FAIL  the sign-in key is set');
  expect(build(`${IDENTITY}var p="https://example.com/privacy";`)).toContain('FAIL  the bundle holds a placeholder (example.com)');
  expect(build('anything', {}, true).trim()).toBe('built'); // development builds are left alone
});

it('refuses placeholders in the files that name the app, and this repository has none', async () => {
  const check = (root: string) => {
    const script = `import(${JSON.stringify(path.join(ROOT, 'scripts/check-release-bundle.mjs'))}).then(({ checkIdentity }) => console.log(JSON.stringify(checkIdentity(process.env.TEST_BUNDLE, { root: ${JSON.stringify(root)} }).failures)))`;
    return JSON.parse(spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: { ...process.env, TEST_BUNDLE: IDENTITY }, encoding: 'utf8' }).stdout);
  };
  expect(check(ROOT)).toEqual([]);
  const copy = mkdtempSync(path.join(tmpdir(), 'release-identity-'));
  writeFileSync(path.join(copy, 'app.json'), readFileSync(path.join(ROOT, 'app.json'), 'utf8').replaceAll('com.pryv.xyz', 'com.example.pryvapp'));
  expect(check(copy)).toEqual(['app.json holds a placeholder (com.example.pryvapp)']);
});
