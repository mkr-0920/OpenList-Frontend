import {
  Alert,
  AlertIcon,
  Button,
  Heading,
  HStack,
  VStack,
} from "@hope-ui/solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { MaybeLoading, ModalInput } from "~/components"
import { useFetch, useRouter, useT } from "~/hooks"
import { handleResp, joinBase, notify, r } from "~/utils"
import {
  Addition,
  DriverConfig,
  DriverItem,
  PResp,
  Storage,
  Type,
} from "~/types"
import { createStore, produce } from "solid-js/store"
import { Item } from "./Item"
import { ResponsiveGrid } from "../common/ResponsiveGrid"
import {
  captchaDriver,
  parseStorageCaptcha,
  type StorageCaptcha,
} from "./189CloudPCCaptcha"
import { CaptchaChallenge } from "./StorageCaptcha"

interface DriverInfo {
  common: DriverItem[]
  additional: DriverItem[]
  config: DriverConfig
}

function GetDefaultValue(type: Type, value?: string) {
  switch (type) {
    case Type.Bool:
      if (value) {
        return value === "true"
      }
      return false
    case Type.Number:
      if (value) {
        return parseInt(value)
      }
      return 0
    case Type.Float:
      if (value) {
        return parseFloat(value)
      }
      return 0
    default:
      if (value) {
        return value
      }
      return ""
  }
}

type Drivers = Record<string, DriverInfo>

const AddOrEdit = () => {
  const t = useT()
  const { params, to } = useRouter()
  const { id } = params
  const [storage, setStorage] = createStore<Storage>({} as Storage)
  const [addition, setAddition] = createStore<Addition>({})
  const [captcha, setCaptcha] = createSignal<StorageCaptcha>()
  const editing = () => Boolean(id || storage.id)
  const clearCaptcha = () => {
    setCaptcha(undefined)
    setAddition("validate_code", "")
  }
  const [driversLoading, loadDrivers] = useFetch(
    (): PResp<Drivers> => r.get("/admin/driver/list"),
    true,
  )
  const [drivers, setDrivers] = createSignal<Drivers>({})
  const initAdd = async () => {
    const resp = await loadDrivers()
    handleResp(resp, setDrivers)
  }

  const [storageLoading, loadStorage] = useFetch(
    (): PResp<Storage> => r.get(`/admin/storage/get?id=${id}`),
    true,
  )
  const [driverLoading, loadDriver] = useFetch(
    (): PResp<DriverInfo> =>
      r.get(`/admin/driver/info?driver=${storage.driver}`),
    true,
  )
  const initEdit = async () => {
    const storageResp = await loadStorage()
    handleResp(storageResp, async (storageData) => {
      setStorage(storageData)
      setAddition(JSON.parse(storageData.addition))
      const challenge = parseStorageCaptcha(
        storageData.driver,
        storageData.status,
      )
      if (challenge) setAddition("validate_code", "")
      setCaptcha(challenge)
      const driverResp = await loadDriver()
      handleResp(driverResp, (driverData) =>
        setDrivers({ [storage.driver]: driverData }),
      )
    })
  }
  if (id) {
    initEdit()
  } else {
    initAdd()
  }
  const [okLoading, ok] = useFetch((): PResp<{ id: number } | null> => {
    setStorage("addition", JSON.stringify(addition))
    return r.post(`/admin/storage/${editing() ? "update" : "create"}`, storage)
  })
  const alert = createMemo(() => {
    const i = drivers()[storage.driver]?.config.alert
    console.log(i)
    if (i) {
      return i.split("|")[0]
    }
  })
  const [exportOpened, setExportOpened] = createSignal(false)
  const [importOpened, setImportOpened] = createSignal(false)
  return (
    <MaybeLoading
      loading={id ? storageLoading() || driverLoading() : driversLoading()}
    >
      <Heading mb="$2">{t(`global.${editing() ? "edit" : "add"}`)}</Heading>
      <VStack mb="$2" spacing="$2">
        <Item
          name="driver"
          default=""
          readonly={editing()}
          required
          searchable
          type={Type.Select}
          options={
            editing() ? storage.driver : Object.keys(drivers()).join(",")
          }
          value={storage.driver}
          full_name_path="storages.common.driver"
          options_prefix="drivers.drivers"
          driver="drivers"
          onChange={(value: string) => {
            setCaptcha(undefined)
            for (const item of drivers()[value].common) {
              setStorage(
                item.name as keyof Storage,
                GetDefaultValue(item.type, item.default) as any,
              )
            }
            // clear addition first
            setAddition(
              produce((addition) => {
                for (const key in addition) {
                  delete addition[key]
                }
              }),
            )
            for (const item of drivers()[value].additional) {
              setAddition(
                item.name,
                GetDefaultValue(item.type, item.default) as any,
              )
            }
            setStorage("driver", value)
          }}
        />
        <Show when={alert()}>
          <Alert status={alert() as any} w="$full">
            <AlertIcon />
            {t(`drivers.config.${storage.driver}.alert`)}
          </Alert>
        </Show>
      </VStack>
      <ResponsiveGrid>
        <Show when={drivers()[storage.driver]}>
          <For each={drivers()[storage.driver].common}>
            {(item) => (
              <Item
                {...item}
                driver="common"
                value={(storage as any)[item.name]}
                onChange={(val: any) => {
                  setStorage(item.name as keyof Storage, val)
                }}
              />
            )}
          </For>
          <For each={drivers()[storage.driver].additional}>
            {(item) => (
              <Item
                {...item}
                driver={storage.driver}
                value={addition[item.name] as any}
                onChange={(val: any) => {
                  if (
                    captcha() &&
                    val !== addition[item.name] &&
                    ["login_type", "username", "password"].includes(item.name)
                  ) {
                    clearCaptcha()
                  }
                  setAddition(item.name, val)
                }}
              >
                <Show
                  when={item.name === "validate_code" ? captcha() : undefined}
                >
                  {(challenge) => (
                    <CaptchaChallenge challenge={challenge()} editing />
                  )}
                </Show>
              </Item>
            )}
          </For>
        </Show>
      </ResponsiveGrid>
      <HStack
        mt="$2"
        spacing="$2"
        gap="$2"
        w="$full"
        wrap={{
          "@initial": "wrap",
          "@md": "unset",
        }}
      >
        <Button
          loading={okLoading()}
          onClick={async () => {
            const driver = storage.driver
            const manualCaptcha =
              driver === captchaDriver && addition.login_type !== "qrcode"
            if (drivers()[storage.driver].config.need_ms) {
              notify.info(t("manage.add_storage-tips"))
              window.open(joinBase("/@manage/messenger"), "_blank")
            }
            const resp = await ok()
            if (manualCaptcha) clearCaptcha()
            const challenge =
              resp.code === 200
                ? undefined
                : parseStorageCaptcha(driver, resp.message)
            if (challenge) {
              // Creation has already succeeded. Retry on this form using update.
              if (resp.data?.id) setStorage("id", resp.data.id)
              setCaptcha(challenge)
              document.getElementById("validate_code")?.focus()
              return
            }
            // TODO maybe can use handleRrespWithNotifySuccess
            handleResp(
              resp,
              () => {
                notify.success(t("global.save_success"))
                to("/@manage/storages", false, { replace: true })
              },
              () => {
                if (resp.data?.id) {
                  to(`/@manage/storages/edit/${resp.data.id}`)
                }
              },
            )
          }}
        >
          {t(`global.${editing() ? "save" : "add"}`)}
        </Button>
        <Button
          colorScheme="accent"
          loading={okLoading()}
          onClick={async () => {
            setExportOpened(true)
          }}
        >
          {t("storages.common.export")}
        </Button>
        <Button
          colorScheme="primary"
          loading={okLoading()}
          onClick={async () => {
            setImportOpened(true)
          }}
        >
          {t("storages.common.import")}
        </Button>
      </HStack>
      <Show when={exportOpened()}>
        <ModalInput
          opened={exportOpened()}
          onClose={() => setExportOpened(false)}
          title={t("storages.common.export_title")}
          type="text"
          tips={t("storages.common.export_tips")}
          defaultValue={JSON.stringify(storage)}
          onSubmit={() => {
            setExportOpened(false)
          }}
        />
      </Show>
      <ModalInput
        opened={importOpened()}
        onClose={() => setImportOpened(false)}
        title={t("storages.common.import_title")}
        type="text"
        tips={t("storages.common.import_tips")}
        onSubmit={(text: string) => {
          try {
            const { id, disabled, modified, status, ...obj }: Storage =
              JSON.parse(text)
            setStorage(obj)
            setAddition(JSON.parse(obj.addition))
            if (obj.driver === captchaDriver) clearCaptcha()
            else setCaptcha(undefined)
            setImportOpened(false)
            notify.success(t("storages.common.import_success"))
          } catch (e: any) {
            notify.error(`Invalid storage format: ${e.message}`)
          }
        }}
      />
    </MaybeLoading>
  )
}

export default AddOrEdit
