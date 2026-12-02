import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  server: { proxy: { '/api/demo-requests': 'http://127.0.0.1:5001', '/api/public': 'http://127.0.0.1:5001', '/api/v1/public': 'http://127.0.0.1:5001' } },
});
