# Xcode Cloud Build Fix

This document explains how the Xcode Cloud build was fixed and provides troubleshooting guidance for future build failures.

## Problem

Xcode Cloud builds were failing with exit code 65 (general build failure) and exit code 127 (command not found).

### Initial Error
```
Error: Command exited with non-zero exit-code: 65
```

The build was failing because Xcode Cloud had no instructions for installing dependencies and preparing the Expo project.

### Second Error (After Initial Fix)
```
/Volumes/workspace/repository/ios/ci_scripts/ci_post_clone.sh: line 21: node: command not found
Error: Command exited with non-zero exit-code: 127
```

The CI script was failing because:
1. `$CI_WORKSPACE` environment variable was empty/unavailable
2. Node.js was not in the PATH
3. No Node.js installation step was present

## Solution

### Created Xcode Cloud CI Script

**File**: `ios/ci_scripts/ci_post_clone.sh`

This script runs automatically after Xcode Cloud clones the repository. It performs the following steps:

1. **Navigate to Repository Root**
   - Xcode Cloud runs the script from `ios/ci_scripts/` directory
   - Use `cd ../..` to reach the repository root
   - Avoid using `$CI_WORKSPACE` as it may not be set

2. **Install Node.js**
   - Uses `n` version manager (lightweight and reliable)
   - Installs Node.js LTS version
   - Adds `n` to PATH for the current session
   
3. **Install Dependencies**
   - Run `npm install --legacy-peer-deps` to install JavaScript dependencies
   - The `--legacy-peer-deps` flag resolves peer dependency conflicts

4. **Run Expo Prebuild**
   - Execute `npx expo prebuild --platform ios --clean`
   - This generates/updates native iOS files required for building
   - The `--clean` flag ensures a fresh build

5. **Install CocoaPods**
   - Navigate to `ios/` directory
   - Run `pod install` to install native iOS dependencies
   - Must be done after prebuild to include all native modules

### Key Script Components

```bash
#!/bin/sh
set -e  # Exit on error
set -x  # Print commands for debugging

# Navigate to repository root (script runs from ios/ci_scripts)
cd ../..

# Install Node.js using n version manager
curl -L https://git.io/n-install | bash -s -- -y
export N_PREFIX="$HOME/n"
export PATH="$N_PREFIX/bin:$PATH"
n lts

# Install npm dependencies
npm install --legacy-peer-deps

# Run Expo prebuild
npx expo prebuild --platform ios --clean

# Install CocoaPods
cd ios
pod install
```

## Why This Works

### `n` Version Manager vs Other Methods

1. **vs Pre-installed Node**: Xcode Cloud doesn't have Node.js pre-installed in the PATH
2. **vs Homebrew**: Installing Homebrew is slow and can be unreliable on CI systems
3. **vs Direct Download**: `n` version manager is simpler and handles PATH configuration automatically

### Directory Navigation

- **Don't use**: `cd "$CI_WORKSPACE"` (variable may be empty)
- **Do use**: `cd ../..` (relative path from script location)

### Expo Prebuild

Expo projects need `expo prebuild` to generate native code before building:
- Creates/updates `ios/PryvChat.xcodeproj`
- Configures native modules
- Updates `Podfile` with required dependencies

## Troubleshooting Future Build Failures

### Build Fails with "command not found"

**Check**: Is the required tool in PATH?
- Add explicit PATH exports in the CI script
- Verify installation commands completed successfully
- Check Xcode Cloud logs for installation errors

### Build Fails with "No such file or directory"

**Check**: Is the script navigating to the correct directory?
- Use `echo "Current directory: $(pwd)"` to debug
- Verify relative paths are correct
- Check that files exist in the repository

### Build Fails with Exit Code 65

**Common causes**:
- Missing dependencies (npm or pods not installed)
- Code signing issues (check provisioning profiles)
- Swift/Objective-C compilation errors
- Missing assets or resources

**Debug steps**:
1. Check the full Xcode Cloud logs for compilation errors
2. Verify all dependencies are installed correctly
3. Test the build locally with `xcodebuild` command
4. Check for missing files in the Xcode project

### Build Fails with Dependency Conflicts

**Solution**: Use `--legacy-peer-deps` flag for npm install
```bash
npm install --legacy-peer-deps
```

### Build Times Out or Takes Too Long

**Optimizations**:
- Use cached dependencies if Xcode Cloud supports it
- Consider using a specific Node.js version instead of `lts`
- Remove `--clean` flag from prebuild if not needed

## Xcode Cloud Environment

### Available Environment Variables

Xcode Cloud provides several environment variables, but availability varies:
- `$CI` - Always set to `true`
- `$CI_WORKSPACE` - May or may not be set (don't rely on it)
- `$CI_PRODUCT_PLATFORM` - Platform being built (e.g., "iOS")

### Script Execution Context

- **Working Directory**: Scripts run from their location (e.g., `ios/ci_scripts/`)
- **User**: Scripts run as a non-root user
- **Permissions**: Ensure scripts are executable (`chmod +x`)
- **Shebang**: Required at the top (`#!/bin/sh`)

## Best Practices

1. **Always use `set -e`**: Exit on first error to fail fast
2. **Use `set -x`**: Print commands for debugging in logs
3. **Add echo statements**: Help track progress in logs
4. **Use relative paths**: More reliable than environment variables
5. **Test locally**: Simulate the CI environment when possible
6. **Keep scripts simple**: Easier to debug and maintain

## Related Files

- **CI Script**: `ios/ci_scripts/ci_post_clone.sh`
- **App Config**: `app.json`
- **EAS Config**: `eas.json`
- **iOS Podfile**: `ios/Podfile`
- **Package File**: `package.json`

## Commits

- Initial CI script: `b42d884` - Add Xcode Cloud CI script for dependency installation
- Node.js fix: `5452600` - Fix Xcode Cloud: install Node.js using n version manager

## Additional Resources

- [Xcode Cloud Documentation](https://developer.apple.com/documentation/xcode/xcode-cloud)
- [Expo Prebuild Documentation](https://docs.expo.dev/workflow/prebuild/)
- [n Version Manager](https://github.com/tj/n)
- [CocoaPods Documentation](https://cocoapods.org/)

## Quick Reference

### Common Xcode Cloud Exit Codes

- **0**: Success
- **1**: General error
- **65**: Build failed (compilation or linking error)
- **127**: Command not found

### Verify Script Locally

Test the CI script logic locally:
```bash
cd ios/ci_scripts
bash -x ci_post_clone.sh
```

### Force Rebuild on Xcode Cloud

If builds are cached incorrectly:
1. Go to Xcode Cloud settings
2. Cancel any running builds
3. Start a new build manually
4. Or push a new commit to trigger a fresh build

