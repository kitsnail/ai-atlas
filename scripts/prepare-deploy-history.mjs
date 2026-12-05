// Cloudflare Workers Builds 是浅克隆（shallow clone）。浅克隆里只有最新一次提交，
// Starlight 的 lastUpdated 会把每一页都算成构建当天，因此部署前先补全 Git 历史。
// 无法补全时直接失败，避免带着错误的日期上线。
import { execFileSync } from 'node:child_process';

const run = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 120_000,
    // 不要在 CI 中弹出凭据交互；错误信息中也不打印远端地址。
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();

try {
  if (run('rev-parse', '--is-shallow-repository') === 'true') {
    console.log('检测到浅克隆，正在拉取完整 Git 历史…');
    run('fetch', '--unshallow', 'origin');
  }
  if (run('rev-parse', '--is-shallow-repository') !== 'false') {
    throw new Error('Git 历史仍不完整');
  }
  console.log('Git 历史完整，可以构建。');
} catch {
  console.error('无法补全 Git 历史，构建中止：浅克隆会让页面的“最近更新”日期全部失真。');
  process.exit(1);
}
