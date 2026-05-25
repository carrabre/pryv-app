#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function usage() {
	console.log(`Usage:
  npm run bump
  npm run bump -- 1.1.3
  npm run bump -- 1.1.3 --ios-build 304 --android-version-code 14

Defaults:
  - No version argument: increments the patch version.
  - No build arguments: increments iOS buildNumber/CURRENT_PROJECT_VERSION and Android versionCode by 1.
`);
}

function readJson(relativePath) {
	const fullPath = path.join(ROOT, relativePath);
	return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function writeFile(relativePath, content, dryRun) {
	if (dryRun) {
		return;
	}

	fs.writeFileSync(path.join(ROOT, relativePath), content);
}

function writeJson(relativePath, value, indent, dryRun) {
	writeFile(relativePath, `${JSON.stringify(value, null, indent)}\n`, dryRun);
}

function parsePositiveInt(name, value) {
	const parsed = Number.parseInt(value, 10);
	if (!Number.isInteger(parsed) || parsed <= 0 || String(parsed) !== String(value)) {
		throw new Error(`${name} must be a positive integer, got "${value}".`);
	}

	return parsed;
}

function parseArgs(argv) {
	const options = {
		version: null,
		iosBuild: null,
		androidVersionCode: null,
		dryRun: false,
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];

		if (arg === '--help' || arg === '-h') {
			usage();
			process.exit(0);
		}

		if (arg === '--dry-run') {
			options.dryRun = true;
			continue;
		}

		if (arg === '--ios-build') {
			options.iosBuild = parsePositiveInt(arg, argv[++i]);
			continue;
		}

		if (arg === '--android-version-code') {
			options.androidVersionCode = parsePositiveInt(arg, argv[++i]);
			continue;
		}

		if (arg.startsWith('-')) {
			throw new Error(`Unknown option "${arg}".`);
		}

		if (options.version) {
			throw new Error(`Unexpected extra argument "${arg}".`);
		}

		options.version = arg;
	}

	return options;
}

function validateVersion(version) {
	if (!/^\d+\.\d+\.\d+$/.test(version)) {
		throw new Error(`Version must use x.y.z format, got "${version}".`);
	}
}

function nextPatchVersion(version) {
	validateVersion(version);
	const parts = version.split('.').map((part) => Number.parseInt(part, 10));
	parts[2] += 1;
	return parts.join('.');
}

function replaceXcodeSetting(contents, key, value) {
	let replacements = 0;
	const next = contents.replace(new RegExp(`(${key} = )[^;]+;`, 'g'), (_, prefix) => {
		replacements += 1;
		return `${prefix}${value};`;
	});

	if (replacements === 0) {
		throw new Error(`Could not find ${key} in ios/pryv.xcodeproj/project.pbxproj.`);
	}

	return next;
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	const app = readJson('app.json');
	const packageJson = readJson('package.json');
	const packageLock = readJson('package-lock.json');
	const pbxPath = 'ios/pryv.xcodeproj/project.pbxproj';
	const pbx = fs.readFileSync(path.join(ROOT, pbxPath), 'utf8');

	const currentVersion = app.expo.version || packageJson.version;
	const nextVersion = options.version || nextPatchVersion(currentVersion);
	validateVersion(nextVersion);

	const currentIosBuild = parsePositiveInt(
		'Current iOS buildNumber',
		String(app.expo.ios.buildNumber),
	);
	const currentAndroidVersionCode = parsePositiveInt(
		'Current Android versionCode',
		String(app.expo.android.versionCode),
	);

	const nextIosBuild = options.iosBuild || currentIosBuild + 1;
	const nextAndroidVersionCode =
		options.androidVersionCode || currentAndroidVersionCode + 1;

	app.expo.version = nextVersion;
	app.expo.ios.buildNumber = String(nextIosBuild);
	app.expo.android.versionCode = nextAndroidVersionCode;

	packageJson.version = nextVersion;
	packageLock.version = nextVersion;
	if (!packageLock.packages || !packageLock.packages['']) {
		throw new Error('package-lock.json is missing the root package entry.');
	}
	packageLock.packages[''].version = nextVersion;

	let nextPbx = replaceXcodeSetting(pbx, 'MARKETING_VERSION', nextVersion);
	nextPbx = replaceXcodeSetting(
		nextPbx,
		'CURRENT_PROJECT_VERSION',
		String(nextIosBuild),
	);

	writeJson('app.json', app, 2, options.dryRun);
	writeJson('package.json', packageJson, '\t', options.dryRun);
	writeJson('package-lock.json', packageLock, '\t', options.dryRun);
	writeFile(pbxPath, nextPbx, options.dryRun);

	const prefix = options.dryRun ? '[dry-run] ' : '';
	console.log(`${prefix}Updated version metadata:`);
	console.log(`  version: ${currentVersion} -> ${nextVersion}`);
	console.log(`  iOS build: ${currentIosBuild} -> ${nextIosBuild}`);
	console.log(
		`  Android versionCode: ${currentAndroidVersionCode} -> ${nextAndroidVersionCode}`,
	);
}

try {
	main();
} catch (error) {
	console.error(error.message);
	console.error('');
	usage();
	process.exit(1);
}
