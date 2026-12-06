import { defineConfig } from 'vite';

// GitHub Pages ではリポジトリ名のサブパスで公開されるため、CI から VITE_BASE=/Rhizochroma/ を渡す。
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  build: { target: 'es2022', sourcemap: false },
});
