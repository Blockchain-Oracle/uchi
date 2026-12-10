/**
 * What someone typed or pasted into a number field, as the digits Uchi keeps. Spaces, dashes, brackets and a pasted
 * country code come out first, and only then is the length capped: an input's own `maxLength` cuts the pasted text
 * before any of that, so "+234 803 123 4567" became "23480312" (Abu, 10 Dec: "the paste is not working").
 */
export function fieldDigits(raw: string, max: number): string {
  return raw.replace(/\D/g, "").slice(0, max)
}

/** A Nigerian phone number in its own 11-digit form (0803…), from a pasted +234 803…, 234803… or 00234803… too. */
export function nigerianPhone(raw: string): string {
  let d = raw.replace(/\D/g, "")
  if (d.startsWith("00234")) d = d.slice(2)
  if (d.startsWith("234") && d.length >= 12) d = `0${d.slice(3).replace(/^0/, "")}`
  return d.slice(0, 11)
}

/**
 * A number abroad without its calling code (the field shows +254 in front): a pasted +254 712…, 254712…, 00254712…
 * or 0712… all keep 712…
 */
export function localPhone(raw: string, callingCode: string, localLength: number): string {
  let d = raw.replace(/\D/g, "")
  if (d.startsWith(`00${callingCode}`)) d = d.slice(2)
  if (d.startsWith(callingCode) && d.length > localLength) d = d.slice(callingCode.length)
  return d.replace(/^0+/, "").slice(0, localLength)
}
