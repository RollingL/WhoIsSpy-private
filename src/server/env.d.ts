// 未写在 wrangler.jsonc 里的可选环境变量（Secret / 测试专用）
interface Env {
  /** 可选的全局访问口令（通过 wrangler secret 配置） */
  ACCESS_PASSCODE?: string;
  /** 词库管理后台的密码（通过 wrangler secret 配置）；不配置则后台不可用 */
  ADMIN_PASSWORD?: string;
  /** 仅自动化测试使用：覆盖各阶段时长的 JSON */
  TEST_TIMINGS?: string;
}
