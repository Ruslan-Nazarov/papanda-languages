// EAS runs this before installing dependencies. Release profiles keep the dev
// client out of the APK (package.json expo.autolinking.exclude). Only the
// `development` profile (PAPANDA_DEV_CLIENT=1) links it back in.
const fs = require('fs');
const path = require('path');

if (process.env.PAPANDA_DEV_CLIENT === '1') {
  const file = path.join(__dirname, '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (pkg.expo && pkg.expo.autolinking) delete pkg.expo.autolinking.exclude;
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  console.log('Development profile: expo-dev-client is linked.');
}
