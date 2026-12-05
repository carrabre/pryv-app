const { withAppBuildGradle, withDangerousMod, withMainApplication } = require('@expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = function withHybridTls(config) {
  config = withAppBuildGradle(config, (mod) => {
    const dependency = 'implementation("org.conscrypt:conscrypt-android:2.10.0")';
    const gradle = mod.modResults.contents;
    if (!gradle.includes(dependency)) {
      const block = /^dependencies\s*\{/m;
      if (!block.test(gradle)) throw new Error('Android app dependencies block is missing.');
      mod.modResults.contents = gradle.replace(block, (start) => start + '\n    ' + dependency);
    }
    return mod;
  });
  config = withMainApplication(config, (mod) => {
    const install = 'dev.pryv.network.PryvHybridTls.install(this)';
    const app = mod.modResults.contents;
    if (!app.includes(install)) {
      if (mod.modResults.language !== 'kt' || !app.includes('super.onCreate()')) {
        throw new Error('Unable to install hybrid TLS in MainApplication.kt.');
      }
      mod.modResults.contents = app.replace('super.onCreate()', 'super.onCreate()\n    ' + install);
    }
    return mod;
  });
  return withDangerousMod(config, ['android', async (mod) => {
    const dir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/dev/pryv/network');
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(path.join(__dirname, 'native/PryvHybridTls.kt'), path.join(dir, 'PryvHybridTls.kt'));
    return mod;
  }]);
};
