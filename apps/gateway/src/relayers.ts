/**
 * The card relayers: four keys, each with one transaction in flight, its nonce kept here and taken from the chain's
 * pending count at start. A send that isn't mined in time quarantines its lane, which keeps rebroadcasting the saved
 * bytes until they land; the others carry on.
 */
import type { Hex, PrivateKeyAccount, PublicClient } from "viem"

/** A lane whose send hasn't been mined by then stops taking purchases until it is. */
const STUCK_AFTER_MS = 15_000
const REBROADCAST_EVERY_MS = 5_000

export type Lane = {
  name: string
  account: PrivateKeyAccount
  nonce: number
  busy: boolean
  stuck: boolean
}

const log = (msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }))

export class Relayers {
  // plain fields, not constructor parameter properties: Node runs this file by stripping its types
  private readonly client: PublicClient
  readonly lanes: Lane[]

  private constructor(client: PublicClient, lanes: Lane[]) {
    this.client = client
    this.lanes = lanes
  }

  static async start(
    client: PublicClient,
    accounts: { name: string; account: PrivateKeyAccount }[],
  ) {
    const lanes: Lane[] = []
    for (const a of accounts) {
      const nonce = await client.getTransactionCount({
        address: a.account.address,
        blockTag: "pending",
      })
      lanes.push({ ...a, nonce, busy: false, stuck: false })
    }
    return new Relayers(client, lanes)
  }

  /** A free lane, or null when all four are busy (the purchase is declined as late rather than queued). */
  take(): Lane | null {
    const lane = this.lanes.find((l) => !l.busy && !l.stuck)
    if (!lane) return null
    lane.busy = true
    return lane
  }

  /** Gives a lane back without having used its nonce (nothing was broadcast). */
  untouched(lane: Lane) {
    lane.busy = false
  }

  /** Re-reads a lane's nonce from the chain (after "nonce too low" or a lost send). */
  async resync(lane: Lane) {
    lane.nonce = await this.client.getTransactionCount({
      address: lane.account.address,
      blockTag: "pending",
    })
  }

  /**
   * Watches a broadcast send until it is mined, then frees its lane. Past `STUCK_AFTER_MS` the lane is quarantined
   * and the raw bytes are sent again every few seconds until a receipt shows.
   */
  watch(lane: Lane, hash: Hex, raw: Hex) {
    const started = Date.now()
    let lastBroadcast = started
    const tick = async () => {
      const r = await this.client.getTransactionReceipt({ hash }).catch(() => null)
      if (r) {
        lane.busy = false
        if (lane.stuck) log("relayer unstuck", { lane: lane.name, hash })
        lane.stuck = false
        return
      }
      const now = Date.now()
      if (!lane.stuck && now - started > STUCK_AFTER_MS) {
        lane.stuck = true
        log("relayer stuck", { lane: lane.name, hash, nonce: lane.nonce - 1 })
      }
      if (lane.stuck && now - lastBroadcast > REBROADCAST_EVERY_MS) {
        lastBroadcast = now
        await this.client.sendRawTransaction({ serializedTransaction: raw }).catch(() => undefined)
      }
      setTimeout(() => void tick(), lane.stuck ? 1_000 : 250)
    }
    setTimeout(() => void tick(), 250)
  }
}
