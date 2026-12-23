const { withAppBuildGradle } = require('@expo/config-plugins');

// React Native does not minify a bundle for Hermes. The release gate (metro.config.js) needs it: only
// minified code has the verified-only flags folded to true, and no comments of packages, some of which
// name example.com. ios/.xcode.env does the same for Xcode.
module.exports = function withMinifiedBundle(config) {
  return withAppBuildGradle(config, (mod) => {
    const args = 'extraPackagerArgs = ["--minify", "true"]';
    const gradle = mod.modResults.contents;
    if (!gradle.includes(args)) {
      const block = /^react\s*\{/m;
      if (!block.test(gradle)) throw new Error('The React Native block of the Android app is missing.');
      mod.modResults.contents = gradle.replace(block, (start) => start + '\n    ' + args);
    }
    return mod;
  });
};
