/**
 * 上传结果的浮层提示（Mantine Notifications）。
 *
 * 同一条 `id`：重试时替换上一条，不会在右上角叠一摞。
 * 成功自动收起得快一点；失败留久一点，并且带一行原始异常便于排查。
 */
import { notifications } from '@mantine/notifications'

/** 固定 id：上传成功 / 失败共用一条位置。 */
const NOTICE_ID = 'sponsor-wall-upload'

export function notifyUploadSuccess(message: string): void {
  notifications.show({
    id: NOTICE_ID,
    color: 'teal',
    title: '上传成功',
    message,
    autoClose: 4000,
  })
}

export function notifyUploadFailure(message: string, detail: string | null): void {
  notifications.show({
    id: NOTICE_ID,
    color: 'red',
    title: '上传失败',
    // 带原始异常时留久一点，够看清那行小字
    autoClose: detail === null ? 6000 : 10000,
    message:
      detail === null ? (
        message
      ) : (
        <div className="text-xs leading-relaxed">
          {message}
          <code className="mt-1 block break-all font-mono text-[10px] leading-relaxed opacity-70">
            {detail}
          </code>
        </div>
      ),
  })
}
