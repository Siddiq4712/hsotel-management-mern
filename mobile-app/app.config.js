module.exports = ({ config }) => ({
  ...config,
  extra: {
    ...config.extra,
    EXPO_GO_API_URL: process.env.EXPO_PUBLIC_EXPO_GO_API_URL,
  },
});
