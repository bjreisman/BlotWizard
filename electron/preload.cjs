const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('blotwizardDesktop', {
  isDesktop: true,
  platform: process.platform,
});
