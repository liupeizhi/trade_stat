/**
 * 在生产环境 代理是无法生效的，所以这里没有生产环境的配置
 * -------------------------------
 * The agent cannot take effect in the production environment
 * so there is no configuration of the production environment
 * For details, please see
 * https://pro.ant.design/docs/deploy
 */
export default {
  dev: {
    '/api': {
      // 本地开发时可通过 API_PROXY_TARGET 指定后端地址：
      //   API_PROXY_TARGET=http://localhost:18890 npm run start:dev
      // 默认指向本机 8080（IDEA 直接运行后端时的默认端口）
      target: process.env.API_PROXY_TARGET || 'http://localhost:8080/',
      changeOrigin: true,
      pathRewrite: {
        '^/api': ''
      }
    },
  },
  test: {
    '/': {
      target: 'http://localhost:18888/',
      changeOrigin: true,
    },
  },
  pre: {
    '/': {
      target: 'http://localhost:18888/',
      changeOrigin: true,
    },
  },
};
