import { ANDROID_CERT_SHA256, ANDROID_PACKAGE } from "@uchi/config"

/** Android: the phone app shares this domain's passkeys. Empty until the app's signing key exists. */
export function GET(): Response {
  if (ANDROID_CERT_SHA256.length === 0) return Response.json([])
  return Response.json([
    {
      relation: [
        "delegate_permission/common.handle_all_urls",
        "delegate_permission/common.get_login_creds",
      ],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: ANDROID_CERT_SHA256,
      },
    },
  ])
}
