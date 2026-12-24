// Crowdin downloads replace src/lang/<locale>; ship these until translated there.
export const storageCaptchaDictionaries: Record<
  string,
  Record<string, string> | undefined
> = {
  "zh-CN": {
    "storages.captcha.image": "天翼云盘登录验证码",
    "storages.captcha.enter": "输入图片中的验证码，然后保存。",
    "storages.captcha.edit": "需要图片验证码。编辑此存储以继续。",
    "storages.captcha.unavailable":
      "无法显示验证码图片。将验证码留空，然后重新保存。",
  },
  "zh-TW": {
    "storages.captcha.image": "天翼雲盤登入驗證碼",
    "storages.captcha.enter": "輸入圖片中的驗證碼，然後儲存。",
    "storages.captcha.edit": "需要圖片驗證碼。編輯此儲存空間以繼續。",
    "storages.captcha.unavailable":
      "無法顯示驗證碼圖片。將驗證碼留空，然後重新儲存。",
  },
}
