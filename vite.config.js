import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Allow canvas sampling from local development ports without forwarding local credentials.
const welcomeProxy = bucket => ({
  target: `https://${bucket}.oss-cn-beijing.aliyuncs.com`,
  changeOrigin: true,
  rewrite: path => path.replace(/^\/__welcome\/(current|legacy)/, ''),
  configure(proxy) {
    proxy.on('proxyReq', request => {
      request.removeHeader('cookie')
      request.removeHeader('authorization')
    })
  },
})

// MapLibre registers built-in constructors for worker serialization. Give its
// registry a separate key so those registrations cannot interfere with Mapbox.
const isolateMapLibreRegistry = () => ({
  name: 'pic4pick-maplibre-registry',
  transform(code, id) {
    if (!id.replaceAll('\\', '/').endsWith('/maplibre-gl/dist/maplibre-gl-shared.mjs')) return null
    return code.replaceAll('_classRegistryKey', '_pic4pickMapLibreRegistryKey')
  },
})

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_')
    let apiUrl
    try {
      apiUrl = new URL(env.VITE_API_BASE_URL)
    } catch {
      throw new Error('Production builds require VITE_API_BASE_URL to be an absolute HTTPS backend URL.')
    }
    const hostname = apiUrl.hostname.toLowerCase()
    if (apiUrl.protocol !== 'https:' || hostname === 'localhost' || hostname.endsWith('.localhost') || /^127\./.test(hostname) || ['0.0.0.0', '[::1]'].includes(hostname)) {
      throw new Error('Production builds cannot use a local or non-HTTPS VITE_API_BASE_URL.')
    }
  }

  return {
  // 自定义域名使用根路径，GitHub Pages 子路径使用 '/pic4pick/'
  base: '/',
  plugins: [react(), isolateMapLibreRegistry()],
  optimizeDeps: { exclude: ['maplibre-gl'] },

  // 性能优化
  build: {
    target: 'esnext',
    minify: 'terser',
    terserOptions: {
      compress: {
        // 只移除 console.log 和 console.debug，保留 console.error 和 console.warn
        pure_funcs: ['console.log', 'console.debug', 'console.info'],
        drop_debugger: true,
        // 保留函数名，方便线上错误栈排查
        keep_fnames: true,
        keep_classnames: true,
      },
      mangle: {
        // 保留函数名和类名，方便线上错误栈排查
        keep_fnames: true,
        keep_classnames: true,
      },
    },
    rollupOptions: {
      output: {
        manualChunks: {
          // 将 react 相关库分离到单独 chunk
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'maplibre-vendor': ['maplibre-gl'],
          // 将工具库分离
          'utils-vendor': ['exifr'],
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },

  // 开发服务器配置
  server: {
    port: 5173,
    host: true,
    proxy: {
      '^/__welcome/current/(origin|ore)/': welcomeProxy('pic4pick'),
      '^/__welcome/legacy/pic4pick/': welcomeProxy('websiteanthony'),
      // 代理 API 请求到后端服务器
      '/api': {
        target: 'http://localhost:3002',
        changeOrigin: true,
      },
      // 代理上传的文件访问
      '/uploads': {
        target: 'http://localhost:3002',
        changeOrigin: true,
      },
      // 代理高德地图搜索 API
      '/amap-api': {
        target: 'https://restapi.amap.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/amap-api/, ''),
      },
    },
  },
  }
})
