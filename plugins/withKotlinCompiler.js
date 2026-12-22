const { withProjectBuildGradle } = require('@expo/config-plugins');

// expo-build-properties' kotlinVersion sets the version libraries ask for, but the compiler itself
// comes from React Native's Gradle plugin (2.0.21), which cannot read react-native-iap's Kotlin 2.2
// dependencies. Pin the compiler to the same version. Keep it equal to `kotlinVersion` in app.json.
module.exports = function withKotlinCompiler(config, { version }) {
  return withProjectBuildGradle(config, (mod) => {
    const pattern = /classpath\((['"])org\.jetbrains\.kotlin:kotlin-gradle-plugin(?::[^'"]*)?\1\)/;
    if (!pattern.test(mod.modResults.contents)) throw new Error('The Kotlin Gradle plugin classpath is missing.');
    mod.modResults.contents = mod.modResults.contents.replace(
      pattern,
      `classpath('org.jetbrains.kotlin:kotlin-gradle-plugin:${version}')`
    );
    return mod;
  });
};
