import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { localWorkspacePlugin } from './vite-plugin-local-workspace';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), localWorkspacePlugin()],
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
