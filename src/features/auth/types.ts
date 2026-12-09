/** 2libra OAuth 用户资料，字段与 /api/v1/me 返回保持一致。 */
export interface OAuthUser {
  id: string
  username: string
  user_number: string
  avatar_url: string | null
  level: number
  /** 2Libra Pro 标识；旧会话没有该字段时按非 Pro 处理。 */
  is_pro?: boolean
}

/** GET /api/auth/config 响应，供前端拼接授权页跳转地址。 */
export interface AuthConfig {
  client_id: string
  redirect_uri: string
}
