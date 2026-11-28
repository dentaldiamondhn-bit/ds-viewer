const config = {
  appId: 'com.dentaldiamond.handy-sensor',
  appName: 'Handy Sensor',
  webDir: 'dist',
  plugins: {
    HandySensor: {
      vendorId: 0x04b4,
      productId: 0x0042,
    },
  },
};

export default config;
