export function getAvailableAndroidUpdate(manifest, installedBuildVersion) {
  const installedVersionCode = Number(installedBuildVersion);
  if (!Number.isSafeInteger(installedVersionCode) || installedVersionCode < 1) return null;

  const { versionCode, versionName, apkUrl } = manifest ?? {};
  if (!Number.isSafeInteger(versionCode) || versionCode <= installedVersionCode) return null;
  if (typeof versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(versionName)) return null;
  if (apkUrl !== `hostel-android-${versionName}.apk`) return null;

  return { versionCode, versionName, apkUrl };
}
