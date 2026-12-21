'use strict'

const fs = require('node:fs')
const path = require('node:path')

// Check the actual unpacked path used by launchGuardian before signing or
// building any installer. No separate download or system service is needed.
module.exports = function verifyGuardian({ appOutDir, electronPlatformName, packager }) {
  const resources = electronPlatformName === 'darwin'
    ? path.join(appOutDir, packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : path.join(appOutDir, 'resources')
  const installed = path.join(resources, 'app.asar.unpacked', 'src', 'guardian.js')
  const source = path.resolve(__dirname, '../src/guardian.js')
  if (!fs.lstatSync(installed).isFile() || !fs.readFileSync(installed).equals(fs.readFileSync(source))) {
    throw new Error('Packaged Talio recovery helper does not match source')
  }
  console.log('Verified bundled Talio recovery helper for ' + electronPlatformName)
}
