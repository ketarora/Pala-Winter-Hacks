import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The preview hostname is allowed per process through __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS (see README).
export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', port: 3000 },
  preview: { host: '0.0.0.0', port: 3000 },
});
