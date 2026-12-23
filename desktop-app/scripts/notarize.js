/**
 * Notarize script for macOS apps
 * 
 * This script runs after signing to notarize the app with Apple.
 * Notarization is required for apps to run without Gatekeeper warnings on macOS.
 * 
 * Required environment variables:
 * - APPLE_ID: Your Apple Developer account email
 * - APPLE_ID_PASSWORD: App-specific password (not your Apple ID password)
 * - APPLE_TEAM_ID: Your Apple Developer Team ID
 * 
 * To create an app-specific password:
 * 1. Go to https://appleid.apple.com/account/manage
 * 2. Sign in with your Apple ID
 * 3. Under "Security", click "Generate Password"
 * 4. Use this password for APPLE_ID_PASSWORD
 * 
 * To find your Team ID:
 * 1. Go to https://developer.apple.com/account
 * 2. Your Team ID is shown in the top right or under Membership
 */

const { notarize } = require('@electron/notarize');
const path = require('path');
const { verifyMacApp } = require('../src/macSigningPolicy');

function getNotarizeOptions(appPath) {
  const keychainProfile = process.env.APPLE_KEYCHAIN_PROFILE;
  if (keychainProfile) {
    return {
      appPath,
      keychainProfile,
    };
  }

  const apiKey = process.env.APPLE_API_KEY;
  const apiKeyId = process.env.APPLE_API_KEY_ID;
  const apiIssuer = process.env.APPLE_API_ISSUER;

  if (apiKey && apiKeyId && apiIssuer) {
    return {
      appPath,
      appleApiKey: apiKey,
      appleApiKeyId: apiKeyId,
      appleApiIssuer: apiIssuer,
    };
  }

  const appleId = process.env.APPLE_ID;
  const appleIdPassword = process.env.APPLE_ID_PASSWORD;
  const teamId = process.env.APPLE_TEAM_ID;

  if (appleId && appleIdPassword && teamId) {
    return {
      appPath,
      appleId,
      appleIdPassword,
      teamId,
    };
  }

  return null;
}

function logMissingCredentialHelp() {
  console.log('Skipping notarization: missing credentials');
  console.log('');
  console.log('Supported notarization credential options:');
  console.log('  1. APPLE_KEYCHAIN_PROFILE=<stored-notarytool-profile>');
  console.log('  2. APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER');
  console.log('  3. APPLE_ID, APPLE_ID_PASSWORD, APPLE_TEAM_ID');
  console.log('');
  console.log('To create a reusable keychain profile:');
  console.log('  xcrun notarytool store-credentials "talio-notary" --apple-id "your-apple-id@email.com" --team-id "XXXXXXXXXX" --password "xxxx-xxxx-xxxx-xxxx"');
}

exports.default = async function notarizing(context) {
  const { electronPlatformName, appOutDir } = context;
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(appOutDir, `${appName}.app`);
  
  // Only notarize macOS builds
  if (electronPlatformName !== 'darwin') {
    console.log('Skipping notarization: not macOS');
    return;
  }

  await verifyMacApp(appPath);
  // Only the reviewed 6.0.40 release push can request signed-only packaging.
  // CI checks the parent commit and exact desktop tree before setting this flag.
  if (process.env.GITHUB_ACTIONS === 'true' &&
      process.env.GITHUB_REPOSITORY === 'TechMW26/Talio' &&
      process.env.GITHUB_EVENT_NAME === 'push' &&
      process.env.GITHUB_REF === 'refs/heads/main' &&
      process.env.TALIO_SIGNED_UNNOTARIZED_RELEASE === '6.0.40' &&
      require('../package.json').version === '6.0.40' &&
      context.packager.appInfo.version === '6.0.40') {
    console.log('Talio 6.0.40: Developer ID app and helper signatures verified. Notarization skipped for this release only.');
    return;
  }
  const required = process.env.REQUIRE_NOTARIZATION === 'true' || process.env.CI === 'true';
  await notarizeAndValidate(appPath, required);
};

exports.notarizeDiskImage = async function notarizeDiskImage(file) {
  if (path.extname(file) !== '.dmg') throw new Error('Expected a signed DMG');
  await notarizeAndValidate(path.resolve(file), true);
};

async function notarizeAndValidate(appPath, required) {
  const notarizeOptions = getNotarizeOptions(appPath);
  if (!notarizeOptions) {
    if (required) throw new Error('macOS release blocked: notarization credentials are required. Configure an Apple keychain profile, API key, or Apple ID credentials.');
    logMissingCredentialHelp();
    return;
  }

  const target = path.basename(appPath);
  try {
    // @electron/notarize waits for Accepted and staples the ticket.
    await notarize(notarizeOptions);
    console.log('Apple accepted and stapled ' + target);
  } catch (error) {
    // Do not forward raw provider/command errors: they can contain credentials.
    const detail = /401|403|invalid credentials|authentication failed/i.test(error.message)
      ? 'Apple authentication failed' : 'Apple submission or stapling failed';
    if (required) throw new Error(detail + ' for ' + target);
    console.warn(detail + ' for ' + target + ' (local build only)');
    return;
  }
  require('node:child_process').execFileSync('xcrun', ['stapler', 'validate', appPath], {
    stdio: 'ignore', timeout: 120000,
  });
  console.log('Validated stapled ticket for ' + target);
}
