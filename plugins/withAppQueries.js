const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Adds Android 11+ package visibility <queries> entries for:
 * - com.rapido.passenger (Rapido app launch from OrdersScreen)
 * - rapido:// URI scheme
 * - tel: URI scheme (1-tap customer & rider calling)
 */
module.exports = function withAppQueries(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    if (!manifest.queries) manifest.queries = [];
    if (manifest.queries.length === 0) manifest.queries.push({});
    const q = manifest.queries[0];

    if (!Array.isArray(q.package)) q.package = [];
    if (!q.package.some((p) => p?.$?.['android:name'] === 'com.rapido.passenger')) {
      q.package.push({ $: { 'android:name': 'com.rapido.passenger' } });
    }

    if (!Array.isArray(q.intent)) q.intent = [];
    const ensureScheme = (scheme) => {
      const exists = q.intent.some(
        (it) => Array.isArray(it?.data) && it.data.some((d) => d?.$?.['android:scheme'] === scheme)
      );
      if (!exists) {
        q.intent.push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [{ $: { 'android:name': 'android.intent.category.BROWSABLE' } }],
          data: [{ $: { 'android:scheme': scheme } }],
        });
      }
    };
    ensureScheme('rapido');
    ensureScheme('tel');

    return cfg;
  });
};
