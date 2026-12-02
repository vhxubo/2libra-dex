/**
 * 绝版徽章的右上角水印角标：放大的圆形飘带印章，两条飘带与「绝版」文字同向向右，
 * 灰色半透明，斜放在卡片角落。只作为装饰，不拦截卡片点击与多选。
 */
export function RetiredMark() {
  return (
    <span
      data-testid="retired-mark"
      role="img"
      aria-label="绝版"
      className="pointer-events-none absolute right-3 top-2 size-20 rotate-12 text-muted-foreground/35 dark:text-muted-foreground/30"
    >
      <svg viewBox="0 0 64 64" className="size-full" fill="none" aria-hidden focusable="false">
        {/* 两条向右飘的飘带，走线与文字平行，压在圆形印章下方 */}
        <path
          d="M34 21C43 18 50 22 61 19L57 24L62 28C52 28 44 31 35 31Z"
          fill="currentColor"
          fillOpacity="0.28"
        />
        <path
          d="M35 32C44 31 52 35 62 34L57 39L61 44C51 42 43 43 35 41Z"
          fill="currentColor"
          fillOpacity="0.18"
        />
        {/* 印章主体：外圈 + 虚线内圈 + 中文文案 */}
        <circle cx="24" cy="30" r="18" fill="currentColor" fillOpacity="0.1" />
        <circle cx="24" cy="30" r="18" stroke="currentColor" strokeWidth="1.6" />
        <circle
          cx="24"
          cy="30"
          r="13.5"
          stroke="currentColor"
          strokeWidth="0.8"
          strokeDasharray="2.5 2.5"
          opacity="0.8"
        />
        <text
          x="24"
          y="30"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize="12"
          fontWeight="700"
          letterSpacing="1.2"
          fill="currentColor"
          fillOpacity="0.95"
        >
          绝版
        </text>
      </svg>
    </span>
  )
}
