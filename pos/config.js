/* Live-build configuration. Firebase public web config baked in
   2026-12-12 (same public config as cupandgoksa.com customer app).
   Transport is 'firebase'; the phone still cannot order until it is
   paired by the shop computer and the merged rules are published.
   No secrets here, ever. appVersion must match the APK versionName. */
window.CNG_CONFIG = {
  appVersion: '1.0.124',
  transport: 'firebase',
  firebase: {
    apiKey: 'AIzaSyAoYsT80oNc505TgobYwTv0T7YfUF_fWRs',
    authDomain: 'cup-and-go-pos-e0ad1.firebaseapp.com',
    databaseURL: 'https://cup-and-go-pos-e0ad1-default-rtdb.firebaseio.com',
    projectId: 'cup-and-go-pos-e0ad1'
  },
  updateManifestUrl: 'https://drive.usercontent.google.com/download?id=1JmnEBv_ahMi596fWmWJ1CNXePPACEezu&export=download&confirm=t',
  // Same Drive manifest file as computer POS (known ID, updated in place
  // each release). Mobile fields: mobileVersion, mobileApkUrl, mobileNotes.
  // A standalone mobile manifest {version, apkUrl, notes} also parses.
  shopId: 'cup-and-go',
  // Web OAuth client for mobile/PWA Google Drive (origin cupandgoksa.com).
  // Web client created 2026-12-14; computer Drive backup is separate.
  driveWebClientId: '600197868931-ut6an2ij2a67i1juvneh9sadvs8l341f.apps.googleusercontent.com'
};
