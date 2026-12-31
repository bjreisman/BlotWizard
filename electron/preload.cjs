const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('wbstudioDesktop', {
  isDesktop: true,
  platform: process.platform,
});
