import { notFound } from "next/navigation"

/** Any other address on the app: the app's own 404, inside the shell. */
export default function Missing() {
  notFound()
}
