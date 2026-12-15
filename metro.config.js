// Always bundle the anonymized dictionary (words.public.json) instead of the
// author's personal study history in words.json. The original words.json on
// disk and user progress on the device stay untouched.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const dataDir = path.join(__dirname, 'src', 'data');
const publicWordsPath = path.join(dataDir, 'public', 'words.public.json');
const wordsRedirect = [path.join(dataDir, 'words.json'), publicWordsPath];

const PUBLIC_DATA_REDIRECTS = new Map([wordsRedirect]);

const normalize = file => path.normalize(file).toLowerCase();
const redirects = new Map([[normalize(wordsRedirect[0]), wordsRedirect[1]]]);

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const result = upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
  if (result && result.type === 'sourceFile') {
    const target = redirects.get(normalize(result.filePath));
    if (target) return { type: 'sourceFile', filePath: target };
  }
  return result;
};

module.exports = config;
module.exports.PUBLIC_DATA_REDIRECTS = PUBLIC_DATA_REDIRECTS;
