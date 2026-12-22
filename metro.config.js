// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Prefer ESM when a package's native/browser mappings target its ESM build.
config.resolver.resolverMainFields = ['react-native', 'browser', 'module', 'main'];

// Expo's default blocks every __tests__ path. The development-only self-test
// (lib/devSelfTest, unreachable in production bundles) imports the shared vectors from
// __tests__/fixtures, so keep blocking the rest of __tests__ but not that folder.
config.resolver.blockList = /(\/__tests__\/(?!fixtures\/).*)$/;

// Add Node.js polyfills for React Native
config.resolver.extraNodeModules = {
  crypto: require.resolve('react-native-quick-crypto'),
  stream: require.resolve('stream-browserify'),
  buffer: require.resolve('buffer'),
  process: require.resolve('process/browser.js'),
  path: require.resolve('path-browserify'),
  os: require.resolve('os-browserify/browser'),
  http: require.resolve('http-browserify'),
  https: require.resolve('https-browserify'),
  url: require.resolve('url'),
  assert: require.resolve('assert'),
  util: require.resolve('util'),
  querystring: require.resolve('querystring'),
  events: require.resolve('events'),
  net: require.resolve('react-native-tcp-socket'),
  tls: require.resolve('react-native-tcp-socket'),
  ws: require.resolve('isomorphic-ws'),
};

config.resolver.extraNodeModules.net = path.resolve(__dirname, 'lib/shims/net');
config.resolver.extraNodeModules.tls = path.resolve(__dirname, 'lib/shims/tls');
config.resolver.extraNodeModules.ws = require.resolve('isomorphic-ws/browser.js');

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // With 'module' preferred above, punycode resolves to its ES build, which has no `ucs2`
  // export. whatwg-url-without-unicode (the URL polyfill @expo/metro-runtime uses for
  // window.location in development builds) calls punycode.ucs2.decode at startup. The
  // CommonJS build has every export.
  if (moduleName === 'punycode' || moduleName === 'punycode/') {
    return context.resolveRequest(context, 'punycode/punycode.js', platform);
  }

  if (platform === 'web' && moduleName === 'react-native') {
    return context.resolveRequest(context, 'react-native-web', platform);
  }

  if (platform === 'web' && moduleName === 'react-native-iap') {
    return context.resolveRequest(
      context,
      path.resolve(__dirname, 'lib/shims/react-native-iap.web.js'),
      platform,
    );
  }

  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }

  return context.resolveRequest(context, moduleName, platform);
};

// babel-preset-expo inlines EXPO_PUBLIC_* values at transform time, and Metro's transform cache is
// not keyed on them: a warm cache could ship another build's flags (a verified-only build with
// isVerifiedOnlyBuild() folded to false). Key the cache on every EXPO_PUBLIC_* value.
// scripts/check-release-bundle.mjs checks the built bundle (docs/CONFIGURATION.md).
const publicEnv = Object.keys(process.env)
  .filter((name) => name.startsWith('EXPO_PUBLIC_'))
  .sort()
  .map((name) => `${name}=${process.env[name]}`)
  .join('\n');
config.cacheVersion = `${config.cacheVersion ?? ''}+expo-public:${require('node:crypto').createHash('sha256').update(publicEnv).digest('hex')}`;

// The release gate runs on every production native bundle as Metro serializes it, before Hermes
// compiles it: a failing check fails `expo export:embed`, and with it the Xcode or Gradle build.
// Every bundle needs a real identity (checkIdentity). A verified-only one is checked in full, against
// the signer and policy hashes in PRYV_RELEASE_PINS (docs/CONFIGURATION.md).
const serializeBundle = config.serializer.customSerializer;
if (typeof serializeBundle === 'function') {
  config.serializer.customSerializer = async (entryPoint, preModules, graph, options) => {
    const output = await serializeBundle(entryPoint, preModules, graph, options);
    const platform = graph.transformOptions?.platform;
    if (options.dev || (platform !== 'ios' && platform !== 'android')) return output;
    // The same rule as isVerifiedOnlyBuild() in lib/pii/inferencePolicy.ts.
    const required = process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    const kind = required === undefined || required === 'false' ? 'standard' : 'verified-only';
    if (kind === 'standard' && process.env.PRYV_RELEASE_PINS) {
      throw new Error('Release gate: PRYV_RELEASE_PINS is set, but EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE is not, so this would not be a verified-only build.');
    }
    // The code as a string, as { code, map }, or as Expo's serial artifacts (export:embed).
    const sources = typeof output === 'string'
      ? [output]
      : typeof output?.code === 'string'
        ? [output.code]
        : (output?.artifacts ?? []).filter((artifact) => artifact.type === 'js').map((artifact) => artifact.source);
    if (!sources.length || sources.some((source) => typeof source !== 'string')) {
      throw new Error(`Release gate: this ${kind} bundle could not be inspected.`);
    }
    const gate = require('node:url').pathToFileURL(path.resolve(__dirname, 'scripts/check-release-bundle.mjs')).href;
    const { checkIdentity, checkReleaseBundle, formatReport } = await import(gate);
    for (const source of sources) {
      const report = kind === 'standard' ? checkIdentity(source) : checkReleaseBundle(source, { env: process.env });
      if (report.failures.length) {
        throw new Error(`Release gate failed for this ${kind} ${platform} bundle:\n${formatReport(report)}`);
      }
      console.log(`Release gate passed for this ${kind} ${platform} bundle (${report.passes.length} checks).`);
    }
    return output;
  };
}

module.exports = config;
