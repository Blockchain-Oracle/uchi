import assert from "node:assert/strict"
import { test } from "node:test"
import { fieldDigits, localPhone, nigerianPhone } from "./digits.ts"

test("a meter number pasted with spaces or dashes keeps all its digits", () => {
  assert.equal(fieldDigits("1111 1111 1111 1", 13), "1111111111111")
  assert.equal(fieldDigits("1111-1111-1111-1\n", 13), "1111111111111")
})

test("a Nigerian phone pasted in any form", () => {
  assert.equal(nigerianPhone("+234 803 123 4567"), "08031234567")
  assert.equal(nigerianPhone("2348031234567"), "08031234567")
  assert.equal(nigerianPhone("+234 (0) 803 123 4567"), "08031234567")
  assert.equal(nigerianPhone("00234 803 123 4567"), "08031234567")
  assert.equal(nigerianPhone("0803-123-4567"), "08031234567")
  assert.equal(nigerianPhone("0803"), "0803")
})

test("a phone abroad loses its calling code and leading 0", () => {
  assert.equal(localPhone("+254 712 345 678", "254", 9), "712345678")
  assert.equal(localPhone("0712 345 678", "254", 9), "712345678")
  assert.equal(localPhone("00254712345678", "254", 9), "712345678")
  assert.equal(localPhone("712345678", "254", 9), "712345678")
  assert.equal(localPhone("2547", "254", 9), "2547")
})
