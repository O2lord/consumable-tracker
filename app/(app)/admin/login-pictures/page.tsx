import { requirePermission } from "@/server/auth/session";
import {
  DEFAULT_PICTURE_SECONDS,
  MAX_PICTURE_SECONDS,
  MIN_PICTURE_SECONDS,
  getLoginPictureSeconds,
  listLoginPictures,
} from "@/server/services/login-picture.service";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialogGroup } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { inputClass } from "@/components/ui/styles";
import {
  removeLoginPictureAction,
  setLoginPictureActiveAction,
  setLoginPictureSecondsAction,
  uploadLoginPictureAction,
} from "./actions";

export const metadata = { title: "Login pictures" };

function SettingsIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default async function LoginPicturesPage() {
  await requirePermission("manage_login_pictures");
  const [rows, seconds] = await Promise.all([listLoginPictures(), getLoginPictureSeconds()]);

  return (
    <div className="flex flex-col gap-6">
      <FormDialogGroup
        header={
          <>
            <h1 className="sr-only">Login pictures</h1>
          </>
        }
        dialogs={[
          {
            buttonLabel: "Picture timing",
            title: "Picture timing",
            icon: <SettingsIcon />,
            primary: false,
            content: (
              <ActionForm
                action={setLoginPictureSecondsAction}
                submitLabel="Save"
                resetOnSuccess={false}
                className="flex flex-wrap items-end gap-3"
              >
                <Field
                  label="Seconds per picture"
                  tip={`A whole number from ${MIN_PICTURE_SECONDS} to ${MAX_PICTURE_SECONDS}. The default is ${DEFAULT_PICTURE_SECONDS}.`}
                >
                  <input
                    name="seconds"
                    type="number"
                    required
                    min={MIN_PICTURE_SECONDS}
                    max={MAX_PICTURE_SECONDS}
                    step={1}
                    defaultValue={seconds}
                    className={`${inputClass} w-28`}
                  />
                </Field>
              </ActionForm>
            ),
          },
          {
            buttonLabel: "Upload picture",
            title: "Upload a picture",
            primary: true,
            content: (
              <ActionForm action={uploadLoginPictureAction} submitLabel="Upload" busyText="Uploading picture...">
                <Field label="Picture" tip="JPG, PNG or WebP, up to 5 MB. A wide, landscape photo works best.">
                  <input name="file" type="file" required accept="image/jpeg,image/png,image/webp" className={inputClass} />
                </Field>
              </ActionForm>
            ),
          },
        ]}
      />

      {rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface p-6 text-sm text-muted">
          No pictures yet. Upload one and it will show on the sign-in page.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((row) => (
            <li key={row.id} className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="relative aspect-[16/10] bg-page">
                {row.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a public Storage URL, shown as is
                  <img
                    src={row.url}
                    alt={row.fileName}
                    loading="lazy"
                    className={`h-full w-full object-cover ${row.active ? "" : "opacity-40 grayscale"}`}
                  />
                ) : null}
                <span
                  className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-xs font-medium ${
                    row.active ? "bg-green-600 text-white" : "bg-zinc-700 text-white"
                  }`}
                >
                  {row.active ? "On" : "Off"}
                </span>
              </div>
              <div className="flex flex-col gap-3 p-3">
                <p className="truncate text-sm font-medium" title={row.fileName}>
                  {row.fileName}
                </p>
                <div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
                  <ActionForm
                    action={setLoginPictureActiveAction}
                    submitLabel={row.active ? "Switch off" : "Switch on"}
                    compact
                    className="flex items-center"
                  >
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="active" value={row.active ? "false" : "true"} />
                  </ActionForm>
                  <ActionForm
                    action={removeLoginPictureAction}
                    submitLabel="Remove"
                    compact
                    danger
                    className="flex items-center"
                    confirm={`Remove ${row.fileName}? The file is deleted and cannot be brought back.`}
                  >
                    <input type="hidden" name="id" value={row.id} />
                  </ActionForm>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
