import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
    environment: 'node',
    // 重いテスト (フィッティング・囲み文字の走査・試し打ちの UI) は、遅い VM で既定の 5 秒を超えうる。断言の失敗ではなく実行時間の問題なので、余裕をもたせる
    testTimeout: 30_000,
  },
});
