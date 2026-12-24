import { Image, Text, VStack } from "@hope-ui/solid"
import { createSignal, Show } from "solid-js"
import { useT } from "~/hooks"
import type { StorageCaptcha } from "./189CloudPCCaptcha"

export function CaptchaChallenge(props: {
  challenge: StorageCaptcha
  editing?: boolean
}) {
  const t = useT()
  const instruction = (readable: boolean) =>
    t(
      !props.editing
        ? "storages.captcha.edit"
        : readable
          ? "storages.captcha.enter"
          : "storages.captcha.unavailable",
    )
  return (
    <VStack
      alignItems="start"
      spacing="$1"
      mb={props.editing ? "$2" : undefined}
      role={props.editing ? "status" : undefined}
    >
      <Show
        when={props.challenge.src}
        keyed
        fallback={<Text>{instruction(false)}</Text>}
      >
        {(src) => {
          const [failed, setFailed] = createSignal(false)
          return (
            <>
              <Show when={!failed()}>
                <Image
                  src={src}
                  alt={t("storages.captcha.image")}
                  maxW="$full"
                  backgroundColor="white"
                  border="1px solid $neutral7"
                  rounded="$sm"
                  onError={() => setFailed(true)}
                />
              </Show>
              <Text>{instruction(!failed())}</Text>
            </>
          )
        }}
      </Show>
    </VStack>
  )
}
