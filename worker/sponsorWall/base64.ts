/**
 * 手写 base64 编码：Worker 里 `btoa` 不接受任意字节，而 `String.fromCharCode(...bytes)`
 * 在头像动辄几十 KB 时会爆栈，所以按 3 字节一组自己拼。
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function encodeBase64(bytes: Uint8Array): string {
  let output = ''
  let index = 0
  for (; index + 2 < bytes.length; index += 3) {
    const chunk = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2]
    output +=
      ALPHABET[(chunk >> 18) & 63] +
      ALPHABET[(chunk >> 12) & 63] +
      ALPHABET[(chunk >> 6) & 63] +
      ALPHABET[chunk & 63]
  }
  const remaining = bytes.length - index
  if (remaining === 1) {
    const chunk = bytes[index] << 16
    output += `${ALPHABET[(chunk >> 18) & 63]}${ALPHABET[(chunk >> 12) & 63]}==`
  } else if (remaining === 2) {
    const chunk = (bytes[index] << 16) | (bytes[index + 1] << 8)
    output += `${ALPHABET[(chunk >> 18) & 63]}${ALPHABET[(chunk >> 12) & 63]}${ALPHABET[(chunk >> 6) & 63]}=`
  }
  return output
}

/** UTF-8 文本 → base64，用于 GitHub contents API 的 content 字段。 */
export function encodeBase64Utf8(text: string): string {
  return encodeBase64(new TextEncoder().encode(text))
}
