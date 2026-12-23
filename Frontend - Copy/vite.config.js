import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1200,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('react') || id.includes('react-dom') || id.includes('react-router') || id.includes('redux')) {
            return 'vendor-react'
          }
          if (id.includes('lucide-react')) return 'vendor-icons'
          if (id.includes('axios')) return 'vendor-http'
          if (id.includes('exceljs')) return 'office-excel'
          // file-saver is tiny; keep it out of the docx chunk so pages that only
          // save files do not download the whole Word library.
          if (id.includes('file-saver')) return 'vendor-filesaver'
          if (id.includes('docx')) return 'office-word'
        },
      },
    },
  },
})
