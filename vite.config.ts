import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function stripChatAttachmentBloat(): Plugin {
  return {
    name: 'strip-aistudio-attachments',
    closeBundle() {
      const bloatDir = path.resolve(process.cwd(), 'dist/assets/aistudio');
      if (fs.existsSync(bloatDir)) {
        fs.rmSync(bloatDir, { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stripChatAttachmentBloat()],
  server: {
    hmr: false,
    proxy: {
      '/api': {
        target: process.env.LOCAL_BACKEND_URL || 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
