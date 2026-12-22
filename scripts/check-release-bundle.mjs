#!/usr/bin/env node
// Release gate for verified-only builds (docs/CONFIGURATION.md, "Release gate"). It parses a built
// JavaScript bundle, before Hermes compiles it, and checks it structurally:
//   1. isVerifiedOnlyBuild() and sealedChannelConfigured() fold to true: each export resolves, by
//      scope, to a function that only returns true and is never reassigned (a same-named inner
//      function does not count),
//   2. every sealed client is created with `root: <nitro module>.AWS_NITRO_ROOT_G1`, and that
//      export is assigned once, from the AWS Nitro Enclaves Root G1 itself (by fingerprint),
//   3. the inlined release-policy signers and policy match pinned SHA-256 hashes (--pins or
//      PRYV_RELEASE_PINS), or else the exact values in this environment,
//   4. no test root and no development self-test code are in it,
//   5. the app has a real identity: a backend, a sign-in key and no placeholder (checkIdentity).
// Metro runs it on every production verified-only bundle as it is serialized (metro.config.js), and
// checkIdentity on every other production native bundle, so a failing check fails
// `expo export:embed`, and the Xcode or Gradle build, before Hermes runs.
// By hand: node scripts/check-release-bundle.mjs [--pins <pins.json>] <bundle.js>
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const babelCore = require('@babel/core');
const parser = createRequire(require.resolve('@babel/core'))('@babel/parser');
const traverse = babelCore.traverse;

// SHA-256 of the AWS Nitro Enclaves Root G1 certificate (DER), as AWS publishes it.
const AWS_ROOT_SHA256 = '641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b';
const FLAGS = ['isVerifiedOnlyBuild', 'sealedChannelConfigured'];
const ROOT_EXPORT = 'AWS_NITRO_ROOT_G1';
const TEST_ROOT_MARKERS = ['TEST attestation root in use', 'EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT'];
const SELF_TEST_MARKERS = ['Dev TEE: attest and verify', 'Open the self-test with', 'The dev TEE URL must be', 'Development self-test'];

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const isTrue = (node) =>
  (node?.type === 'BooleanLiteral' && node.value === true) ||
  (node?.type === 'UnaryExpression' && node.operator === '!' && node.argument.type === 'NumericLiteral' && node.argument.value === 0);
const memberName = (node) => (node?.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier' ? node.property.name : null);
// `x.f` or the minifier's `(0, x.f)`.
const calleeMember = (node) => (node?.type === 'SequenceExpression' ? node.expressions[node.expressions.length - 1] : node);
const propertyValue = (object, key) =>
  object.properties.find((property) => property.type === 'ObjectProperty' && !property.computed &&
    ((property.key.type === 'Identifier' && property.key.name === key) || (property.key.type === 'StringLiteral' && property.key.value === key)))?.value;

// Metro's module table: __d(function (global, require, importDefault, importAll, module, exports, dependencyMap) {...}, id, [deps]).
function indexModules(ast) {
  const modules = new Map();
  for (const statement of ast.program.body) {
    const call = statement.type === 'ExpressionStatement' ? statement.expression : null;
    if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier' || call.callee.name !== '__d') continue;
    const [factory, id, deps] = call.arguments;
    if (factory?.type !== 'FunctionExpression' || id?.type !== 'NumericLiteral') continue;
    modules.set(id.value, { factory, deps: deps?.type === 'ArrayExpression' ? deps.elements.map((element) => element?.value) : [] });
  }
  return modules;
}

// One module factory, re-parsed on its own so Babel can resolve every name by scope.
function analyzeModule(code, factory) {
  const file = parser.parse(`(${code.slice(factory.start, factory.end)})`, { sourceType: 'script' });
  let fn = null;
  traverse(file, {
    FunctionExpression(path) {
      fn = path;
      path.stop();
    },
  });
  const [, requireParam, , , , exportsParam, depsParam] = fn.node.params.map((param) => param.name);
  const own = (path, name) => name && path.scope.getBinding(name) === fn.scope.getBinding(name);
  const exports = [];
  const rootWrites = [];
  const clients = [];
  fn.traverse({
    AssignmentExpression(path) {
      const name = memberName(path.node.left);
      if (!name) return;
      const onExports = path.node.left.object.type === 'Identifier' && path.node.left.object.name === exportsParam && own(path, exportsParam);
      if (onExports) exports.push({ name, right: path.get('right') });
      if (name === ROOT_EXPORT) rootWrites.push({ onExports, right: path.node.right });
    },
    CallExpression(path) {
      if (memberName(calleeMember(path.node.callee)) === 'createSealedClient') clients.push(path);
    },
  });
  // The module a local name was required from: `X = require(dependencyMap[k])`.
  const requiredModule = (path, name) => {
    const binding = path.scope.getBinding(name);
    const init = binding?.path.isVariableDeclarator() ? binding.path.node.init : null;
    if (!binding || binding.constantViolations.length || init?.type !== 'CallExpression') return null;
    const [arg] = init.arguments;
    const calleeOk = init.callee.type === 'Identifier' && init.callee.name === requireParam && own(binding.path, requireParam);
    const argOk = arg?.type === 'MemberExpression' && arg.computed && arg.object.type === 'Identifier' && arg.object.name === depsParam &&
      own(binding.path, depsParam) && arg.property.type === 'NumericLiteral';
    return calleeOk && argOk ? arg.property.value : null;
  };
  return { exports, rootWrites, clients, requiredModule };
}

// The function an export resolves to, by scope: inline, or a local never reassigned.
function exportedFunction(right) {
  if (right.isFunctionExpression() || right.isArrowFunctionExpression()) return right.node;
  if (!right.isIdentifier()) return null;
  const binding = right.scope.getBinding(right.node.name);
  if (!binding || binding.constantViolations.length) return null;
  if (binding.path.isFunctionDeclaration()) return binding.path.node;
  const init = binding.path.isVariableDeclarator() ? binding.path.node.init : null;
  return init?.type === 'FunctionExpression' || init?.type === 'ArrowFunctionExpression' ? init : null;
}

const returnsTrue = (fn) =>
  fn && fn.params.length === 0 &&
  (fn.body.type === 'BlockStatement'
    ? fn.body.body.length === 1 && fn.body.body[0].type === 'ReturnStatement' && isTrue(fn.body.body[0].argument)
    : isTrue(fn.body));

// The string a client option was built from: a literal, `parse("…")`, or `"…" || null`.
function literal(node) {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'CallExpression' && node.arguments.length === 1) return literal(node.arguments[0]);
  if (node?.type === 'LogicalExpression' && node.operator === '||') return literal(node.left);
  return null;
}

function readPins(pinsPath) {
  if (!pinsPath) return null;
  const pins = JSON.parse(readFileSync(pinsPath, 'utf8'));
  const hex = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (!hex(pins?.signersSha256) || !hex(pins?.policySha256)) throw new Error(`${pinsPath} must hold signersSha256 and policySha256 (64 lowercase hex).`);
  return pins;
}

// What the public-source edition holds in place of a real identity.
const PLACEHOLDER = /(?:[a-z0-9-]+\.)*\bexample\.(?:com|org|net)\b|\bcom\.example\.[a-z0-9.]+/i;
const IDENTITY_FILES = ['app.json', 'ios/pryv.xcodeproj/project.pbxproj', 'ios/pryv/Info.plist', 'android/app/build.gradle'];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Checks what every production app needs: the address of a backend, a sign-in key, and no
 * placeholder in the bundle or in the files that name the app. `root` holds those files.
 */
export function checkIdentity(code, { root = ROOT } = {}) {
  const passes = [];
  const failures = [];
  const check = (ok, label) => (ok ? passes : failures).push(label);
  const [placeholder] = PLACEHOLDER.exec(code) ?? [];
  check(!placeholder, placeholder ? `the bundle holds a placeholder (${placeholder})` : 'the bundle holds no placeholder');
  check(/\bTEE_ENCLAVE_URL\s*=\s*[\w$]+\(\s*(["'])https:\/\/[^"']+\1/.test(code), 'the backend address is set (EXPO_PUBLIC_TEE_ENCLAVE_URL)');
  check(/(["'])pk_(?:live|test)_[A-Za-z0-9+/=]{8,}\1/.test(code), 'the sign-in key is set (EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY)');
  for (const name of IDENTITY_FILES) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    const [found] = PLACEHOLDER.exec(readFileSync(file, 'utf8')) ?? [];
    check(!found, found ? `${name} holds a placeholder (${found})` : `${name} holds no placeholder`);
  }
  return { passes, failures };
}

/**
 * Checks a bundle. `env` supplies the expected signers and policy (EXPO_PUBLIC_PRYV_SEALED_SIGNERS,
 * EXPO_PUBLIC_PRYV_SEALED_POLICY) and the test root to look for; `pinsPath` names a JSON file with
 * their SHA-256 hashes, which take precedence. Returns the passing and failing checks.
 */
export function checkReleaseBundle(code, { env = process.env, pinsPath = env.PRYV_RELEASE_PINS, root } = {}) {
  const passes = [];
  const failures = [];
  const check = (ok, label) => (ok ? passes : failures).push(label);
  let ast;
  try {
    ast = parser.parse(code, { sourceType: 'script' });
  } catch (error) {
    check(false, `the bundle parses (${error.message})`);
    return { passes, failures };
  }
  const modules = indexModules(ast);
  const analyzed = new Map();
  for (const [id, module] of modules) {
    const source = code.slice(module.factory.start, module.factory.end);
    if ([...FLAGS, ROOT_EXPORT, 'createSealedClient'].some((name) => source.includes(name))) {
      analyzed.set(id, analyzeModule(code, module.factory));
    }
  }

  // 1. The flags.
  for (const flag of FLAGS) {
    const exported = [...analyzed.values()].flatMap((module) => module.exports.filter((entry) => entry.name === flag && !entry.right.isUnaryExpression({ operator: 'void' })));
    check(exported.length > 0 && exported.every((entry) => returnsTrue(exportedFunction(entry.right))), `${flag}() folds to true`);
  }

  // 2. The trust root of every sealed client.
  const rootModules = [...analyzed].filter(([, module]) =>
    module.rootWrites.some((write) => write.onExports && !(write.right.type === 'UnaryExpression' && write.right.operator === 'void')));
  const strayRootWrites = [...analyzed].some(([id, module]) =>
    module.rootWrites.some((write) => !write.onExports || !rootModules.some(([rootId]) => rootId === id)));
  const awsRootModules = new Set(rootModules.filter(([, module]) => {
    const values = module.rootWrites.filter((write) => !(write.right.type === 'UnaryExpression' && write.right.operator === 'void'));
    const encoded = values.length === 1 ? literal(values[0].right) : null;
    return values.length === 1 && values[0].right.type === 'CallExpression' && memberName(calleeMember(values[0].right.callee)) === 'fromBase64' &&
      encoded !== null && sha256(Buffer.from(encoded, 'base64')) === AWS_ROOT_SHA256;
  }).map(([id]) => id));
  check(rootModules.length === 1 && awsRootModules.size === 1 && !strayRootWrites, `${ROOT_EXPORT} is the AWS Nitro Enclaves Root G1, assigned once`);
  const clients = [];
  for (const [id, module] of analyzed) {
    for (const call of module.clients) {
      const options = call.node.arguments[0];
      if (options?.type !== 'ObjectExpression') {
        clients.push({ ok: false });
        continue;
      }
      const root = propertyValue(options, 'root');
      const source = root?.type === 'MemberExpression' && memberName(root) === ROOT_EXPORT && root.object.type === 'Identifier'
        ? module.requiredModule(call, root.object.name)
        : null;
      const required = source === null ? undefined : modules.get(id)?.deps[source];
      clients.push({ ok: required !== undefined && awsRootModules.has(required), signers: literal(propertyValue(options, 'signers')), policy: literal(propertyValue(options, 'policy')) });
    }
  }
  check(clients.length > 0 && clients.every((client) => client.ok), `every sealed client pins ${ROOT_EXPORT} and nothing else (${clients.length} found)`);

  // 3. The release-policy signers and policy.
  let pins = null;
  try {
    pins = readPins(pinsPath);
  } catch (error) {
    check(false, error.message);
  }
  const signers = new Set(clients.map((client) => client.signers));
  const policies = new Set(clients.map((client) => client.policy));
  const [inlinedSigners] = signers;
  const [inlinedPolicy] = policies;
  const inlined = signers.size === 1 && policies.size === 1 && typeof inlinedSigners === 'string' && typeof inlinedPolicy === 'string';
  check(inlined, 'the sealed client inlines one signer set and one policy');
  if (pins) {
    check(inlined && sha256(inlinedSigners) === pins.signersSha256, `the signers match the pinned SHA-256 (${pins.signersSha256.slice(0, 12)}…)`);
    check(inlined && sha256(inlinedPolicy) === pins.policySha256, `the policy matches the pinned SHA-256 (${pins.policySha256.slice(0, 12)}…)`);
  } else if (!pinsPath) {
    const expected = [['EXPO_PUBLIC_PRYV_SEALED_SIGNERS', inlinedSigners], ['EXPO_PUBLIC_PRYV_SEALED_POLICY', inlinedPolicy]];
    for (const [name, value] of expected) {
      check(Boolean(env[name]) && inlined && env[name] === value, env[name] ? `${name} from this environment is inlined exactly` : `${name} is set in this environment (or pass --pins)`);
    }
  }

  // 4. No test root and no self-test code.
  const testRoot = env.EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT;
  if (testRoot) check(!code.includes(testRoot), 'the test root from this environment is absent');
  for (const marker of TEST_ROOT_MARKERS) check(!code.includes(marker), `no test-root code ("${marker}")`);
  for (const marker of SELF_TEST_MARKERS) check(!code.includes(marker), `no self-test code ("${marker}")`);

  // 5. The app's identity.
  const identity = checkIdentity(code, { root });
  return { passes: [...passes, ...identity.passes], failures: [...failures, ...identity.failures] };
}

export function formatReport({ passes, failures }) {
  return [...passes.map((line) => `ok    ${line}`), ...failures.map((line) => `FAIL  ${line}`)].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const pinsAt = args.indexOf('--pins');
  const pinsPath = pinsAt === -1 ? process.env.PRYV_RELEASE_PINS : args[pinsAt + 1];
  const bundlePath = args.filter((_, index) => pinsAt === -1 || (index !== pinsAt && index !== pinsAt + 1))[0];
  if (!bundlePath || (pinsAt !== -1 && !pinsPath)) {
    console.error('Usage: node scripts/check-release-bundle.mjs [--pins <pins.json>] <bundle.js>');
    process.exit(2);
  }
  const report = checkReleaseBundle(readFileSync(bundlePath, 'utf8'), { env: process.env, pinsPath });
  console.log(formatReport(report));
  if (report.failures.length) {
    console.error(`\n${report.failures.length} release check(s) failed for ${bundlePath}. Rebuild with a clean Metro cache (npx expo export:embed ... --reset-cache) and the release environment.`);
    process.exit(1);
  }
  console.log(`\nRelease checks passed for ${bundlePath}.`);
}
