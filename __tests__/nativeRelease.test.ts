import { readFileSync } from 'fs';
import path from 'path';

// Settings of the native projects. .github/workflows/native.yml builds and starts the real apps.
const source = (name: string) => readFileSync(path.resolve(__dirname, '..', name), 'utf8');

it('minifies the bundle of Xcode and Gradle builds, because the release gate reads minified code', async () => {
  expect(source('ios/.xcode.env')).toMatch(/^export EXTRA_PACKAGER_ARGS="--minify true"$/m);
  expect(JSON.parse(source('app.json')).expo.plugins).toContain('./plugins/withMinifiedBundle');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const config = require('../plugins/withMinifiedBundle')({ name: 'pryv', slug: 'pryv' });
  const gradle = async (contents: string) =>
    (await config.mods.android.appBuildGradle({ ...config, modRequest: {}, modResults: { language: 'groovy', contents } })).modResults.contents;
  const once = await gradle('react {\n    bundleCommand = "export:embed"\n}\n');
  expect(once).toBe('react {\n    extraPackagerArgs = ["--minify", "true"]\n    bundleCommand = "export:embed"\n}\n');
  expect(await gradle(once)).toBe(once);
  await expect(gradle('dependencies {}')).rejects.toThrow('React Native block');
});
