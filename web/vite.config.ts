import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // familytree dev sets these, from ~/dotfiles/.config/project-access/hosts.txt
    port: Number(process.env.WEB_PORT) || 5173,
    proxy: { '/api': `http://localhost:${process.env.PORT || 4000}` },
  },
});
