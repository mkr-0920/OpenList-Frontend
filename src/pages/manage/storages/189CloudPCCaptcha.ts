export const captchaDriver = "189CloudPC"

export interface StorageCaptcha {
  src?: string
}

export function parseStorageCaptcha(
  driver: string,
  message?: string,
): StorageCaptcha | undefined {
  if (driver !== captchaDriver || !message) return

  // Storage initialization errors can wrap this same envelope with a prefix.
  const envelope = /(?:^|: )need img validate code: ([\s\S]*)$/.exec(message)
  if (!envelope) return

  const image =
    /^<img src="(data:image\/(?:png|jpeg|gif);base64,([A-Za-z0-9+/]+={0,2}))"\/>$/.exec(
      envelope[1],
    )
  return { src: image && image[2].length % 4 === 0 ? image[1] : undefined }
}
