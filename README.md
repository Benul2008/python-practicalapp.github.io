# BNK Python Lab - Android project (v10)

## New in 1.3
* Restart Shell button on the Terminal bar (also `restart` or Ctrl+F5).
* Project tree with folders, per-item menu (long-press or the three dots), select opened file, expand/collapse all, External Libraries, project zip export.

## New in 1.2
* Shell: head, wc, grep, cp, mv, touch, open, history, `sql <file.db>` mode, Tab completion, saved history, multi-line paste, phone key bar.
* SQL: all results shown, rollback on error, foreign keys enforced, hints, history, sample data, CSV import/export, Run works on `.sql` files.
* Progress from the earlier "My Learning" build is carried over.

## Build the app
1. Unzip into a NEW folder.
2. In Command Prompt inside the folder:  `npm install`
3. Then:  `npx cap sync android`   (copies `www` into the Android project)
4. Then:  `npx cap open android`
5. Android Studio: Build > Build Bundle(s) / APK(s) > Build APK(s)  (debug)  -  or the signed release steps below.

## Release APK to share (do this once, then reuse the same key forever)
1. Android Studio: Build > Generate Signed App Bundle / APK > APK > Create new key store. Keep the .jks file and both passwords safe (back them up).
2. Optional but recommended: create `android\keystore.properties` (never share this file):

       storeFile=C:\\path\\to\\bnk-release.jks
       storePassword=YOUR_STORE_PASSWORD
       keyAlias=YOUR_ALIAS
       keyPassword=YOUR_KEY_PASSWORD

   After that, Build > Build APK(s) with the **release** variant produces a signed `app-release.apk` automatically.
3. Before every new release raise `versionCode` (a whole number, +1) and `versionName` in `android\app\build.gradle`.
4. Always run `npx cap sync android` BEFORE building, so the APK contains your latest `www` files.

## Updating the app on a phone - students keep their files
* Install the new APK **over** the old one (do NOT uninstall). This works when both APKs are signed with the same key and the new `versionCode` is higher.
* One-time exception: a release APK cannot be installed over a *debug* APK (different keys). Uninstall the debug version once - this deletes the files stored in that app, so use Save file first.
* Files are kept in the app's storage (two copies: localStorage and IndexedDB). Uninstalling the app or "Clear data" deletes them, so students should use **Save file** for anything important.

## Before zipping the project to send it
Delete these generated folders first (they are rebuilt automatically and make the zip 100+ MB):
`node_modules`, `android\app\build`, `android\.gradle`, `android\.idea`, `android\build`, `android\local.properties` (contains your Windows user name), and any `*.apk`.
Never include your `.jks` key or `keystore.properties`.

## Progress, bookmarks and notes
* **Progress** (chart button in the top bar): completed practicals, progress per topic, "continue where you left off", run count and day streak. A practical is completed when it runs without an error, or when the student ticks it.
* **Bookmarks**: star a practical (beside the file tabs, or in the dashboard). Tap a line number, or the bookmark button, to bookmark a line.
* **Notes**: the Notes tab under the editor keeps one note per practical or file. "Save all notes to device" is at the bottom of the dashboard.
* This is all stored on the phone, separately from the files, and is deleted by uninstalling or "Clear data".
* The code is in `www/learn.js`. Progress is remembered by lesson file name + practical title, so renaming a practical in `www/lessons` resets its progress.

## Offline
Python, SQLite and the fonts are bundled, so the app works without internet. Packages that are not bundled (numpy, pandas, matplotlib, ...) are downloaded the first time a program imports them and need internet.
