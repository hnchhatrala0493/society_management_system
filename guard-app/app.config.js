/**
 * Adds the Firebase file to app.json when the build has one. On EAS, GOOGLE_SERVICES_JSON is a file variable
 * holding this app's google-services.json; without it the app builds as before, but Android push stays off.
 */
module.exports = ({ config }) => process.env.GOOGLE_SERVICES_JSON
  ? { ...config, android: { ...config.android, googleServicesFile: process.env.GOOGLE_SERVICES_JSON } }
  : config;
