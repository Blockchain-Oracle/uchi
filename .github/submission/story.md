![Uchi: a digital dollar account and card for Africans](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/banner-light.png)

**A digital dollar account and card for Africans.** Get paid by invoice, pay bills back home, and spend with a virtual card, all from one passkey account on Aevum. Every bill and every card purchase is held on chain until it lands, or comes back by itself.

| Demo video | Try it | Live app | Live status | AI apps | Docs | Code |
|---|---|---|---|---|---|---|
| [youtu.be/VlhRsccLvvo](https://youtu.be/VlhRsccLvvo) | [uchipay.xyz/demo](https://uchipay.xyz/demo) | [app.uchipay.xyz](https://app.uchipay.xyz) | [uchipay.xyz/status](https://uchipay.xyz/status) | [mcp.uchipay.xyz](https://mcp.uchipay.xyz) | [docs.uchipay.xyz](https://docs.uchipay.xyz/docs/guide) | [GitHub](https://github.com/Blockchain-Oracle/uchi) |

[![Watch the Uchi demo (4:03)](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/demo-cover.jpg)](https://youtu.be/VlhRsccLvvo)

**Reviewing with an AI assistant?** Give it the [README](https://github.com/Blockchain-Oracle/uchi#readme) and the whole docs as one file, [docs.uchipay.xyz/llms-full.txt](https://docs.uchipay.xyz/llms-full.txt): every claim links to the code that does it.

## At a glance

| | |
|---|---|
| **What it is** | One passkey account of tUSD8 on Aevum: invoices in; bills, airtime and a virtual card out |
| **Who it's for** | Africans, wherever they live, who keep money in digital dollars and spend it on bills back home and online |
| **What it pays** | Nigeria: 12 electricity companies, 4 airtime and 4 data networks, 4 TV services, WAEC and JAMB PINs. Airtime in 10 more African countries |
| **Safe by construction** | You see whose meter it is before you pay; the dollars wait in an escrow on Aevum until the biller delivers, or come back by themselves |
| **Who can pay** | You (Face ID, no gas), family abroad (a pay link, from any wallet), a client (an invoice), a schedule, and Claude or ChatGPT inside an allowance a contract enforces |
| **On Aevum** | 8 contracts written for Uchi, QDay's bundler (EntryPoint v0.7), tUSD8 with EIP-3009 and ERC-1271 |
| **Tracks** | Entered in **Decentralized Payments**; also covers Invoice Payments, Confirmation of Payee and Native AI Assistants |

## The problem

Every day, people across Africa pay for airtime, data, electricity and TV. More of them now keep their money in digital dollars, and crypto wallets already let them pay these bills from those dollars: MiniPay, one of them, [reports over 21 million activated wallets](https://minipay.to/), and its bills app [sells Nigerian airtime, data, electricity and TV](https://minipay.to/blog/buy-airtime-data-pay-bills-on-minipay-get-10-cashback-with-bitgifty).

In most apps, from a dollar wallet or a bank, a bill goes like this:

1. Pick the electricity company and type the 13-digit meter number.
2. Pay. The money leaves your account at once.
3. Wait for the token, on screen or by SMS or email.

If anything goes wrong, the money is already gone:

- **One wrong digit** and the token lands on a stranger's meter. The company won't move it: Ikeja Electric [refused to re-allocate a ₦300,000 payment](https://www.legit.ng/people/1680118-electricity-lady-cries-mistakenly-recharging-s-meter-n300k/) in October 2025.
- **A payment that fails** stays with the app until support answers. One OPay customer was [still chasing a refund after a week; another waited nine days](https://technext24.com/fintech/fintech-customer-complaints-social-media/). Nigeria's central bank and telecoms regulator have [drafted a rule](https://www.cbn.gov.ng/Out/2026/CCD/Exposure%20Draft%20of%20CBN_NCC%20Framework%20on%20Failed%20Airtime%20and%20Data%20Purchase%20Transactions%20%282%29.pdf) that failed airtime and data be refunded within 30 seconds, with no action from the customer.
- **A dollar card** is prepaid: before you can buy anything, you move your dollars onto the card company's balance, and it holds them.

Apps that take digital dollars for bills work the same way. Bitrefill [refunds a failed order by itself](https://docs.bitrefill.com/docs/refunds), but to store credit or a crypto address, and it never checks whose meter it is. Nothing holds the money in between and lets it go only when the bill has arrived.

## What Uchi does

Uchi brings this to Aevum, the network QDay built: the dollars (tUSD8) stay in one passkey account, and every payment out of it is safe by construction:

- **Get paid.** Sign an invoice with Face ID (EIP-712, checked on Aevum through ERC-1271). The client pays it once: with Uchi, from any wallet with one signature, or by plain transfer to the invoice's own address. A second payment, or a payment after a cancel, is refused and nothing moves.
- **Pay bills back home.** **Before** money moves you see whose meter it is, read from the biller's own record. **While** the bill is on its way, the dollars wait in `BillEscrow`. **After**, the escrow pays out only on delivery, and the money comes back by itself when it doesn't arrive.
- **Spend with a card.** A Lithic virtual card with no balance of its own: each purchase is a hold in `CardHolds`, inside a limit a contract enforces, mined before the issuer hears "approve" (2.0 s median, 3.0 s worst over 20 timed holds, inside Lithic's 6 s). A hold that is never charged comes back by itself.
- **Let others pay.** Someone at home sets up the bill with the name checked and shares a link; family abroad pays it from any wallet (one EIP-3009 signature, relayed, no gas). Auto top-ups pay on a schedule. Claude, ChatGPT and other MCP apps pay only inside an allowance signed on Aevum: a new meter or an amount over the cap is a mined, refused transaction, and Stop in the chat revokes it in one tap.

| Confirmation of payee: the holder's name from the biller's record, before any money moves | AI apps pay only inside the allowance you sign on Aevum |
|---|---|
| [![Pay, step 3: Is this them?](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/screen-name-check.jpg)](https://app.uchipay.xyz/pay/electricity) | [![AI apps pay within your allowance](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/screen-ai.jpg)](https://mcp.uchipay.xyz) |
| **Try it in two minutes:** four real things on Aevum's test network | **Live status** from real payments, down to each biller's last answers |
| [![Try Uchi in two minutes](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/screen-demo.jpg)](https://uchipay.xyz/demo) | [![Live status from real payments](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/screen-status.jpg)](https://uchipay.xyz/status) |

## One bill, end to end

Our first test payment, 9 Dec: Ikeja Electric, meter `1111111111111` (a test number). Uchi shows the holder's name from Ikeja Electric's record and the price in dollars, signed for 60 seconds. One Face ID funds the order on Aevum; the gas is paid by Uchi's paymaster. The worker buys the token under its own request id (saved before the call), checks the answer matches what was paid for, and releases the escrow: **Delivered, ₦1,000 · 79.9 kWh, token 2636 …7802.**

| Test meter (Ikeja Electric) | What happens |
|---|---|
| `1111111111111` | Delivered with a token; the escrow releases the money |
| `1234567890123` | The biller says no; the money is refunded |
| `201000000000` | Stays pending; the money comes back by itself at its deadline |

![A bill's life on Aevum](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/bill-flow-light.png)

## Who can do what

| Who | Can | Can't |
|---|---|---|
| You | Pay, sign invoices, set limits, stop any allowance or card in one transaction | Spend past a limit you signed |
| Uchi's worker | Release a funded bill to the one settlement address after delivery, or refund it to you | Send held money anywhere else |
| Anyone | Call `refundExpired` after the deadline: the money goes back to the payer | Take it themselves |
| An AI app | Pay saved bills and buy with its own card inside its allowance | Pay a new meter, exceed its cap, shop where it's not allowed; each refusal is mined |
| Someone holding your shared card | Buy inside its limit | See your balance or change the limit |
| The admin | Pause new money in | Pause a refund, or touch held money |

## Architecture

![System](https://raw.githubusercontent.com/Blockchain-Oracle/uchi/main/.github/assets/system-light.png)

| Contract on Aevum | Address | What it does |
|---|---|---|
| `BillAccount` (implementation) | [0x9C42…CDdc](https://explorer-test.qday.info/address/0x9C4258F5C3a90901E629f264B631c322e2B1CDdc) | ERC-4337 v0.7 passkey account: WebAuthn P-256, ERC-7739, ERC-7821 |
| `BillAccountFactory` | [0x2b79…E8F5](https://explorer-test.qday.info/address/0x2b79d634F523ec211356DEf8740aA433ea37E8F5) | Makes each account at a known address on the first payment |
| `BillPaymaster` | [0xAa02…8792](https://explorer-test.qday.info/address/0xAa02AC45865E70052Ba9D96448d2839006438792) | Pays gas only for operations Uchi signed |
| `BillEscrow` | [0x7ADA…5e61](https://explorer-test.qday.info/address/0x7ADA31F4106163F15916d0F814b45972050c5e61) | Holds a bill until delivery; two ways out: the payer, or one settlement address fixed at deploy |
| `CardHolds` | [0x1a99…Ca48](https://explorer-test.qday.info/address/0x1a99Df105382B56faB7d8FBfDF1c83363429Ca48) | Holds each card purchase before the issuer hears "approve" |
| `Allowances` | [0xAee5…8A5e](https://explorer-test.qday.info/address/0xAee57e0277C445338fC9300D205bd1C57F7F8A5e) | Cap per period, most per spend, lifetime cap, a Merkle root of allowed bills, allowed shop kinds |
| `Invoices` | [0x7E14…540E](https://explorer-test.qday.info/address/0x7E148e0aa10F6B6005504DD1FA186d1513a5540E) | Checks the signature first, then takes payment once |
| `InvoiceInboxes` | [0x07b2…630b](https://explorer-test.qday.info/address/0x07b29Af25B4e9f0E3173f02F5975a64cFd50630b) | A CREATE2 address per invoice, so a plain transfer pays it |

- **QDay infrastructure:** Aevum testnet (chain 44005), tUSD8 (EIP-3009 `receiveWithAuthorization`, EIP-2612, ERC-1271), QDay's bundler and EntryPoint v0.7, the explorer linked from every status and receipt.
- **Off chain:** a Next.js web app with the MCP server and its own OAuth 2.1; a worker (pg-boss) that buys, requeries, releases, refunds and relays, never paying a biller twice; a card gateway that answers Lithic only after the hold is mined; a Ponder indexer. Real providers in their test systems: Paybeta and VTpass (Nigeria), Africa's Talking (six countries), Lithic (card). English, French and Swahili.

## Proof on Aevum testnet

| What happened | Transaction |
|---|---|
| A bill delivered, the escrow released | [0x5ad03fd6…](https://explorer-test.qday.info/tx/0x5ad03fd60135a476ceb8073dd07d4370908d19d95ba73f37746da387255cd3eb) |
| A bill nobody answered, sent back by `refundExpired` | [0x7ea2e27f…](https://explorer-test.qday.info/tx/0x7ea2e27f3e3eb0e3d072f6ad5b8595c4e88a830aedd19cc33fc6d4e27fa16295) |
| A card purchase held on chain before approval | [0x500bad6a…](https://explorer-test.qday.info/tx/0x500bad6a33bbb805913fb98fade8bad5d8203fbcc8b738980be67fa995bcdc41) |
| A wallet paid a family member's pay link with one relayed signature | [0x919a8528…](https://explorer-test.qday.info/tx/0x919a8528ea9ecb935ce7c505d71bed2a5135d897e6e048c1e305096a5b0ffdf5) |
| An AI app tried a meter its allowance doesn't list: refused | [0xddaa3513…](https://explorer-test.qday.info/tx/0xddaa35133b242508de256700790f74fde202f7bdd32993ed37e90e3b42d3c61c) |
| An AI app went over its allowance: refused | [0x0d5674ce…](https://explorer-test.qday.info/tx/0x0d5674ce83471b9006674bf35afcc9282c8aef1d79677e16ab93d2b53c9260b5) |
| Stop pressed in the chat: allowance revoked | [0xbc11b400…](https://explorer-test.qday.info/tx/0xbc11b400ea49f5420f673da04b62584e0c08c91f80681115a95cb01d3480ebf2) |
| An invoice paid once | [0xb22ef405…](https://explorer-test.qday.info/tx/0xb22ef40567573f0d657a560981f8b25faf266b948f4733a497bd23d9cc6776c0) |
| The same invoice paid again: refused | [0x3d9ac9c7…](https://explorer-test.qday.info/tx/0x3d9ac9c748b158106ff73a47012b48de4dc119211b6c895559df4f1648ea6245) |

**Tests:** 118 contract tests (unit, fuzz and 5 invariants), 8 fork tests against Aevum with the real tUSD8 and EntryPoint, 72 TypeScript tests. CI runs them all, a Docker build with a health check, and gitleaks over the whole history. Every address, transaction and test is in the [README](https://github.com/Blockchain-Oracle/uchi#proof).

## How to try it (two minutes)

1. Open [uchipay.xyz/demo](https://uchipay.xyz/demo) and pick **Pay a test meter**: see whose meter it is, pay with Face ID (your first payment makes your account, gas is on Uchi), and watch it go from Held to Delivered with the token.
2. **Buy with the card:** make a card with a limit, then play the shop: the purchase is approved only once its hold is mined on Aevum.
3. **Send an invoice** and pay it from another browser or a wallet; pay it again and see the refusal.
4. **Connect Claude or ChatGPT** at [mcp.uchipay.xyz](https://mcp.uchipay.xyz), let it pay a saved meter, then ask for a new one: Aevum refuses.

New accounts get $0.35 of test dollars once; QDay's faucet (Discord `#faucet`) gives 5 tUSD8 per account.

## Honest limits

Everything runs on Aevum testnet with tUSD8, and every provider is in its sandbox: nothing real is bought. VTpass's sandbox has been answering with system errors since 10 Dec afternoon, so Nigerian electricity and airtime run through Paybeta and `/status` names what is down. Africa's Talking's sandbox never confirms a top-up, so in its six countries a test payment comes back by itself. Aevum's public RPC can lag and the chain sometimes pauses; Uchi then refuses new payments up front instead of letting them wait.

## What's next

Mainnet when Aevum's opens: live biller accounts (VTpass, for one, pays API resellers a commission on every sale), a card programme with Lithic, and a $0 fee to the person, with revenue from biller commissions and card interchange. Then more countries' bills, a phone app, and payroll paid straight into Uchi accounts.
