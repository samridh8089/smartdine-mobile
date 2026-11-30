module.exports = () => {
  const isRider = process.env.APP_VARIANT === 'rider' || process.env.EAS_BUILD_PROFILE === 'rider';
  if (isRider) {
    const riderConfig = require('./app.rider.json');
    return {
      ...riderConfig.expo,
      slug: 'smartdine-mobile-app',
      extra: {
        eas: {
          projectId: 'ce3e3736-755b-46c6-ab6d-285377cbe349'
        }
      }
    };
  }
  const mainConfig = require('./app.json');
  return mainConfig.expo;
};
