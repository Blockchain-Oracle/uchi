import type { Actor, EmailOwner } from "@uchi/services"
import { z } from "zod"

/** Which address a request is about: the signed-in account's, a pay link's (its asker), a payment's (its payer). */
export const OwnerInput = z.object({
  owner: z.enum(["account", "link", "payment"]),
  id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{6,64}$/)
    .optional(),
})

export function ownerOf(input: z.infer<typeof OwnerInput>, actor: Actor): EmailOwner | null {
  if (input.owner === "account")
    return actor.viewer ? { kind: "account", id: actor.viewer.accountId } : null
  return input.id ? { kind: input.owner, id: input.id } : null
}
