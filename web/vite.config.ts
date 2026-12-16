import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { jassubNormalCanvas } from './src/build/jassubNormalCanvas';

export default defineConfig({
  plugins: [react()],
  // The subtitle renderer (JASSUB) runs in a module worker. Its canvas must be a normal one (see jassubNormalCanvas).
  worker: { format: 'es', plugins: () => [jassubNormalCanvas()] },
  server: {
    port: 5173,
    // ws: the watch-party sync socket (/api/party/:id/socket).
    proxy: { '/api': { target: 'http://localhost:7979', ws: true } },
  },
});
