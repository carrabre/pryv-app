import { spawnSync } from 'child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

// The advisory check of CI (scripts/check-advisories.mjs) and the reasons for its exceptions.
const ROOT = path.resolve(__dirname, '..');
const PLIST = { name: 'plist', severity: 'high', range: '<5.0.1', title: 'recursion', url: 'https://github.com/advisories/GHSA-rwwr-mcmf-whxp' };
const report = path.join(mkdtempSync(path.join(tmpdir(), 'advisories-')), 'report.json');

function check(content: object, today = '2026-12-22') {
  writeFileSync(report, JSON.stringify(content));
  return spawnSync(process.execPath, ['scripts/check-advisories.mjs', report, today], { cwd: ROOT, encoding: 'utf8' });
}
const vulnerable = (...via: object[]) => ({ vulnerabilities: { plist: { via }, xcode: { via: ['plist'] } } });

it('accepts an exception until its date and no other advisory', () => {
  expect(check(vulnerable(PLIST)).status).toBe(0);
  expect(check(vulnerable(PLIST), '2027-03-31').status).toBe(0);
  expect(check(vulnerable(PLIST), '2027-04-01').status).toBe(1);

  const other = { ...PLIST, url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' };
  const result = check(vulnerable(PLIST, other));
  expect(result.status).toBe(1);
  expect(result.stderr).toBe('high: plist <5.0.1: recursion https://github.com/advisories/GHSA-aaaa-bbbb-cccc\n');
  expect(check(vulnerable({ ...PLIST, name: 'xcode' })).status).toBe(1);
  expect(check(vulnerable({ ...other, severity: 'critical' })).status).toBe(1);
  expect(check(vulnerable({ ...other, severity: 'moderate' })).status).toBe(0);
});

it('fails when npm gives no report', () => {
  expect(check({ message: 'audit endpoint returned an error' }).status).toBe(1);
});

it('keeps the reasons for the exceptions true', () => {
  const read = (folder: string) =>
    (readdirSync(path.join(ROOT, folder), { recursive: true }) as string[])
      .filter((name) => /(?<!\.d)\.[jt]sx?$/.test(name))
      .map((name) => readFileSync(path.join(ROOT, folder, name), 'utf8'))
      .join('\n');

  const app = ['app', 'components', 'constants', 'hooks', 'lib', 'providers', 'screens', 'services', 'store', 'subscriptions', 'utils'].map(read).join('\n');
  expect(app).toContain("from 'react-native-svg'");
  expect(app).not.toMatch(/['"](react-native-svg\/css|query-string|decode-uri-component)['"]/);

  const router = read('node_modules/expo-router/build').replace(/^\s*\/\/.*$/gm, '');
  expect(new Set(router.match(/queryString\.\w+/g))).toEqual(new Set(['queryString.stringify']));

  expect(read('node_modules/plist/lib')).toContain('parsePlistXML');
  expect(read('node_modules/plist')).not.toMatch(/parseBinary|bplist/);
});
