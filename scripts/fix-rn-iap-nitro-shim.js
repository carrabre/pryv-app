#!/usr/bin/env node
/* eslint-env node */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const scriptPath = process.argv[1]
  ? path.resolve(process.argv[1])
  : path.join(process.cwd(), "scripts", "fix-rn-iap-nitro-shim.js");
const projectRoot = path.resolve(path.dirname(scriptPath), "..");
const generatedRoot = path.join(
  projectRoot,
  "node_modules",
  "react-native-iap",
  "nitrogen",
  "generated"
);
const swiftShimPath = path.join(
  generatedRoot,
  "ios",
  "swift",
  "NitroReceiptValidationAndroidOptions.swift"
);
const cppShimPath = path.join(
  generatedRoot,
  "shared",
  "c++",
  "NitroReceiptValidationAndroidOptions.hpp"
);
const sharedCppDir = path.join(generatedRoot, "shared", "c++");
const podPublicHeadersDir = path.join(
  projectRoot,
  "ios",
  "Pods",
  "Headers",
  "Public",
  "NitroIap"
);
const podsProjectPath = path.join(
  projectRoot,
  "ios",
  "Pods",
  "Pods.xcodeproj",
  "project.pbxproj"
);
const generatedSwiftDir = path.join(generatedRoot, "ios", "swift");
const initConnectionConfigSwiftPath = path.join(
  generatedSwiftDir,
  "InitConnectionConfig.swift"
);

function ensureFile(filePath, content) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir) || fs.existsSync(filePath)) {
    return false;
  }
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

function generatePbxId(existingIds) {
  let id = "";
  do {
    id = crypto.randomBytes(12).toString("hex").toUpperCase();
  } while (existingIds.has(id));
  existingIds.add(id);
  return id;
}

function insertBeforeMarker(contents, marker, insertion) {
  const index = contents.indexOf(marker);
  if (index === -1) {
    throw new Error(`Unable to find marker: ${marker}`);
  }
  return `${contents.slice(0, index)}${insertion}${contents.slice(index)}`;
}

function repairNitroIapSwiftSourcesInPodsProject() {
  if (!fs.existsSync(podsProjectPath) || !fs.existsSync(generatedSwiftDir)) {
    return { changed: false, addedGroup: 0, addedSources: 0 };
  }

  let pbxproj = fs.readFileSync(podsProjectPath, "utf8");
  const swiftFiles = fs
    .readdirSync(generatedSwiftDir)
    .filter((name) => name.endsWith(".swift"))
    .sort();

  const swiftGroupRegex =
    /(46EB2E00003070 \/\* swift \*\/ = \{\n[\s\S]*?children = \(\n)([\s\S]*?)(\n\s*\);\n\s*name = swift;\n\s*path = swift;\n\s*sourceTree = "<group>";\n\s*\};)/;
  const sourcesRegex =
    /(46EB2E0001D040 \/\* Sources \*\/ = \{\n[\s\S]*?files = \(\n)([\s\S]*?)(\n\s*\);\n\s*runOnlyForDeploymentPostprocessing = 0;\n\s*\};)/;

  const swiftGroupMatch = pbxproj.match(swiftGroupRegex);
  const sourcesMatch = pbxproj.match(sourcesRegex);
  if (!swiftGroupMatch || !sourcesMatch) {
    return { changed: false, addedGroup: 0, addedSources: 0 };
  }

  const existingIds = new Set((pbxproj.match(/\b[0-9A-F]{24}\b/g) || []).map((id) => id.toUpperCase()));

  const fileRefByName = new Map();
  const fileRefRegex = /([0-9A-F]{24}) \/\* ([^*]+\.swift) \*\/ = \{isa = PBXFileReference;/g;
  let match;
  while ((match = fileRefRegex.exec(pbxproj)) !== null) {
    fileRefByName.set(match[2], match[1]);
  }

  const buildFileByName = new Map();
  const buildFileRegex =
    /([0-9A-F]{24}) \/\* ([^*]+\.swift) in Sources \*\/ = \{isa = PBXBuildFile; fileRef = ([0-9A-F]{24}) \/\* [^*]+\.swift \*\//g;
  while ((match = buildFileRegex.exec(pbxproj)) !== null) {
    buildFileByName.set(match[2], match[1]);
  }

  const groupNames = new Set(
    (swiftGroupMatch[2].match(/\/\* ([^*]+\.swift) \*\//g) || []).map((token) =>
      token.replace(/^\/\* /, "").replace(/ \*\/$/, "")
    )
  );
  const sourceNames = new Set(
    (sourcesMatch[2].match(/\/\* ([^*]+\.swift) in Sources \*\//g) || []).map((token) =>
      token.replace(/^\/\* /, "").replace(/ in Sources \*\/$/, "")
    )
  );

  const compilerFlagsMatch = pbxproj.match(
    /46EB2E0001D0A0 \/\* HybridRnIap\.swift in Sources \*\/ = \{isa = PBXBuildFile; fileRef = 46EB2E00002D00 \/\* HybridRnIap\.swift \*\/; settings = \{COMPILER_FLAGS = "([^"]+)"; \}; \};/
  );
  const compilerFlags =
    compilerFlagsMatch && compilerFlagsMatch[1]
      ? compilerFlagsMatch[1]
      : "-DRCT_NEW_ARCH_ENABLED=1 -DFOLLY_NO_CONFIG -DFOLLY_MOBILE=1 -DFOLLY_USE_LIBCPP=1 -DFOLLY_CFG_NO_COROUTINES=1 -DFOLLY_HAVE_CLOCK_GETTIME=1 -Wno-comma -Wno-shorten-64-to-32";

  const missingGroupFiles = swiftFiles.filter((name) => !groupNames.has(name));
  const missingSourceFiles = swiftFiles.filter((name) => !sourceNames.has(name));
  if (missingGroupFiles.length === 0 && missingSourceFiles.length === 0) {
    return { changed: false, addedGroup: 0, addedSources: 0 };
  }

  const createdFileRefEntries = [];
  const createdBuildFileEntries = [];

  const ensureFileRefId = (name) => {
    const existing = fileRefByName.get(name);
    if (existing) {
      return existing;
    }
    const id = generatePbxId(existingIds);
    fileRefByName.set(name, id);
    createdFileRefEntries.push(
      `\t\t${id} /* ${name} */ = {isa = PBXFileReference; includeInIndex = 1; lastKnownFileType = sourcecode.swift; path = ${name}; sourceTree = "<group>"; };`
    );
    return id;
  };

  const ensureBuildFileId = (name) => {
    const existing = buildFileByName.get(name);
    if (existing) {
      return existing;
    }
    const fileRefId = ensureFileRefId(name);
    const id = generatePbxId(existingIds);
    buildFileByName.set(name, id);
    createdBuildFileEntries.push(
      `\t\t${id} /* ${name} in Sources */ = {isa = PBXBuildFile; fileRef = ${fileRefId} /* ${name} */; settings = {COMPILER_FLAGS = "${compilerFlags}"; }; };`
    );
    return id;
  };

  const groupInsertions = [];
  for (const name of missingGroupFiles) {
    const fileRefId = ensureFileRefId(name);
    groupInsertions.push(`\t\t\t\t${fileRefId} /* ${name} */,`);
  }

  const sourceInsertions = [];
  for (const name of missingSourceFiles) {
    const buildFileId = ensureBuildFileId(name);
    sourceInsertions.push(`\t\t\t\t${buildFileId} /* ${name} in Sources */,`);
  }

  if (createdBuildFileEntries.length > 0) {
    pbxproj = insertBeforeMarker(
      pbxproj,
      "/* End PBXBuildFile section */",
      `${createdBuildFileEntries.join("\n")}\n`
    );
  }
  if (createdFileRefEntries.length > 0) {
    pbxproj = insertBeforeMarker(
      pbxproj,
      "/* End PBXFileReference section */",
      `${createdFileRefEntries.join("\n")}\n`
    );
  }
  if (groupInsertions.length > 0) {
    const groupPrefix = swiftGroupMatch[2].endsWith("\n") ? "" : "\n";
    pbxproj = pbxproj.replace(swiftGroupRegex, `$1$2${groupPrefix}${groupInsertions.join("\n")}\n$3`);
  }
  if (sourceInsertions.length > 0) {
    const sourcePrefix = sourcesMatch[2].endsWith("\n") ? "" : "\n";
    pbxproj = pbxproj.replace(sourcesRegex, `$1$2${sourcePrefix}${sourceInsertions.join("\n")}\n$3`);
  }

  fs.writeFileSync(podsProjectPath, pbxproj, "utf8");
  return {
    changed: true,
    addedGroup: groupInsertions.length,
    addedSources: sourceInsertions.length,
  };
}

function patchInitConnectionConfigSwift() {
  if (!fs.existsSync(initConnectionConfigSwiftPath)) {
    return false;
  }

  const contents = fs.readFileSync(initConnectionConfigSwiftPath, "utf8");
  if (
    !contents.includes("bridge.std__optional_AlternativeBillingModeAndroid_") ||
    contents.includes("Pryv iOS compatibility shim")
  ) {
    return false;
  }

  const patchedContent = `///
/// InitConnectionConfig.swift
/// This file was generated by nitrogen and patched during pod install.
/// https://github.com/mrousavy/nitro
///

import NitroModules

/**
 * Pryv iOS compatibility shim.
 *
 * react-native-iap's generated iOS extension for InitConnectionConfig imports
 * Android-only std::optional enum fields through Swift/C++ interop. Xcode 16.2
 * crashes while emitting that generated code. iOS ignores these Android config
 * fields, so expose read-only nil accessors and keep the C++ typealias intact.
 */
public typealias InitConnectionConfig = margelo.nitro.iap.InitConnectionConfig

public extension InitConnectionConfig {
  var alternativeBillingModeAndroid: AlternativeBillingModeAndroid? {
    return nil
  }

  var enableBillingProgramAndroid: BillingProgramAndroid? {
    return nil
  }
}
`;

  fs.writeFileSync(initConnectionConfigSwiftPath, patchedContent, "utf8");
  return true;
}

const swiftShimContent = `//
// Compatibility shim for NitroIap iOS builds.
// Some package releases reference this generated Swift file from Pods, but do
// not ship it in nitrogen/generated/ios/swift. Alias to the Google options
// type, which represents the Android receipt payload shape.
//

import Foundation

public typealias NitroReceiptValidationAndroidOptions = NitroReceiptValidationGoogleOptions
`;

const cppShimContent = `//
// Compatibility shim for NitroIap iOS builds.
// Some package releases reference this generated C++ header from Pods, but do
// not ship it in nitrogen/generated/shared/c++.
//

#pragma once

#include "NitroReceiptValidationGoogleOptions.hpp"

namespace margelo::nitro::iap {
using NitroReceiptValidationAndroidOptions = NitroReceiptValidationGoogleOptions;
} // namespace margelo::nitro::iap
`;

let changed = false;

if (patchInitConnectionConfigSwift()) {
  changed = true;
}

if (ensureFile(swiftShimPath, swiftShimContent)) {
  changed = true;
}

if (ensureFile(cppShimPath, cppShimContent)) {
  changed = true;
}

if (fs.existsSync(sharedCppDir) && fs.existsSync(podPublicHeadersDir)) {
  const entries = fs.readdirSync(sharedCppDir).filter((name) => name.endsWith(".hpp"));
  let repaired = 0;

  for (const name of entries) {
    const sourcePath = path.join(sharedCppDir, name);
    const linkPath = path.join(podPublicHeadersDir, name);

    let needsLink = true;
    try {
      const stat = fs.lstatSync(linkPath);
      if (!stat.isSymbolicLink()) {
        needsLink = false;
      } else {
        const targetPath = fs.readlinkSync(linkPath);
        const resolvedTarget = path.resolve(path.dirname(linkPath), targetPath);
        if (fs.existsSync(resolvedTarget)) {
          needsLink = false;
        } else {
          fs.unlinkSync(linkPath);
          needsLink = true;
        }
      }
    } catch {
      needsLink = true;
    }

    if (!needsLink) {
      continue;
    }

    const relativeTarget = path.relative(path.dirname(linkPath), sourcePath);
    fs.symlinkSync(relativeTarget, linkPath);
    repaired += 1;
  }

  if (repaired > 0) {
    changed = true;
  }
}

const swiftRepairResult = repairNitroIapSwiftSourcesInPodsProject();
if (swiftRepairResult.changed) {
  changed = true;
}

if (changed) {
  process.stdout.write("Repaired react-native-iap Nitro generated files.\n");
}
