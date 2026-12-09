const { withAndroidManifest } = require("expo/config-plugins");

/**
 * Strips expo-audio's unused AudioRecordingService (foregroundServiceType="microphone")
 * from the merged AndroidManifest so Play Console does not require microphone justification.
 */
module.exports = function withStripMicrophoneService(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults;
    if (!manifest.manifest.$["xmlns:tools"]) {
      manifest.manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    }

    const app = manifest.manifest.application?.[0];
    if (app) {
      app.service = app.service || [];
      const targetName = "expo.modules.audio.service.AudioRecordingService";
      const alreadyPresent = app.service.some(
        (s) => s?.$?.["android:name"] === targetName
      );
      if (!alreadyPresent) {
        app.service.push({
          $: {
            "android:name": targetName,
            "tools:node": "remove",
          },
        });
      }
    }
    return mod;
  });
};
