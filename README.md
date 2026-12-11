<p align="center">
  <a href="https://uchipay.xyz">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
      <img src=".github/assets/banner-light.png" alt="Uchi: a digital dollar account and card for Africans. Get paid by invoice, pay bills, and spend with the card. An AI assistant like Claude can pay the bills you allow." width="100%">
    </picture>
  </a>
</p>

<h1 align="center">Uchi</h1>

<p align="center"><b>A digital dollar account and card for Africans.</b><br>
Get paid by invoice, pay bills back home, and spend with a virtual card, all from one passkey account on Aevum.<br>
Every bill and every card purchase is held on chain until it lands, or comes back by itself.</p>

<p align="center">
  <a href="https://app.uchipay.xyz"><b>Open the app</b></a> ·
  <a href="https://uchipay.xyz/demo"><b>Try it in two minutes</b></a> ·
  <a href="#demo-video"><b>Demo video</b></a> ·
  <a href="https://uchipay.xyz/status"><b>Live status</b></a> ·
  <a href="https://docs.uchipay.xyz/docs/guide"><b>Docs</b></a> ·
  <a href="https://mcp.uchipay.xyz"><b>Add it to an AI app</b></a> ·
  <a href="#contracts-on-aevum-testnet"><b>Contracts</b></a>
</p>

---

**Spend digital dollars on real life from one account: get paid by invoice, pay bills back home and buy with a card, with every bill and card purchase checked and held on Aevum first.** Uchi is a passkey account of tUSD8 on [Aevum testnet](https://explorer-test.qday.info). You sign an invoice with Face ID and your client pays it once, from any wallet or by plain transfer. The same dollars pay electricity, airtime, data, TV and exam PINs in Nigeria and top up phones in 10 more African countries: you see whose meter it is before you pay, and the money waits in an escrow contract until the biller delivers. The virtual card has no balance of its own: each purchase is a hold on Aevum, mined before the card issuer hears "approve". Family abroad can pay your bill from a link, a schedule can pay it every month, and Claude or ChatGPT can pay it inside an allowance that a contract enforces.

Built for the **QDay Aevum Builder Challenge #1** · Invoice Payments · Confirmation of Payee · Decentralized Payments · Native AI Assistants ([how it meets the challenge](#how-uchi-meets-the-hackathon)). *Uchi* means "home".

## At a glance

| | |
|---|---|
| **What it is** | One dollar account (tUSD8 on Aevum) with three ways to spend and one way in: invoices in, bills and airtime out, a virtual card, and dollars sent to any Aevum address |
| **Who it's for** | Africans, wherever they live, who keep money in digital dollars and spend it on bills back home and online |
| **What it pays** | Nigeria: 12 electricity companies, 4 airtime and 4 data networks, 4 TV services, WAEC and JAMB PINs ([`billers.ts`](packages/config/src/billers.ts)). Airtime in 10 more countries: Ghana, Cameroon, Rwanda, Eswatini, Kenya, Uganda, Tanzania, South Africa, Zambia, Malawi ([`countries.ts`](packages/config/src/countries.ts)) |
| **Who can pay** | You (Face ID, no gas), family abroad (a pay link or a tap sticker, from any wallet), a client (an invoice), a schedule (auto top-up), and an AI app over MCP, each inside limits you sign once |
| **On Aevum** | 8 contracts written for Uchi: a passkey ERC-4337 account and its factory, a paymaster, `BillEscrow`, `CardHolds`, `Allowances`, `Invoices`, `InvoiceInboxes` ([addresses](#contracts-on-aevum-testnet)). QDay's bundler (EntryPoint v0.7) carries every passkey payment |
| **Safety** | Held money can go only back to the payer or to one settlement address fixed at deploy; pausing never blocks a refund; after the deadline anyone can send it back ([`HeldMoney.sol`](packages/contracts/src/HeldMoney.sol)). An AI app's or a card's limit is a contract's, and a refusal is a mined transaction |
| **Real and test** | Real integrations, in their test systems: Paybeta and VTpass for Nigerian bills, Africa's Talking for airtime in six countries, Lithic for the card. Test dollars on Aevum testnet; nothing real is bought |
| **Proof** | [Transactions on the explorer](#transactions), a [live status page](https://uchipay.xyz/status) from real payments, 122 contract tests plus 8 fork tests against Aevum, 72 TypeScript tests |
| **Size** | About 83,000 lines of TypeScript, Solidity and CSS (5,960 of Solidity), written from 9 Dec 2026 (first commit `783a786`) |
| **Demo video** | [youtu.be/VlhRsccLvvo](https://youtu.be/VlhRsccLvvo) (4:03), also on [uchipay.xyz/demo](https://uchipay.xyz/demo) with chapters and every transaction it recorded |
| **Try it** | [uchipay.xyz/demo](https://uchipay.xyz/demo): pay a test meter, buy with the card, send an invoice, give an AI app an allowance. Your first payment makes your account |

**Reviewing with an AI assistant?** Give it this README and the whole docs as one file, [`docs.uchipay.xyz/llms-full.txt`](https://docs.uchipay.xyz/llms-full.txt) (or [`uchipay.xyz/llms.txt`](https://uchipay.xyz/llms.txt) for the index). Every claim below links to the code that does it; [Everything Uchi does](#everything-uchi-does) and [Under the hood](#under-the-hood) are the full reference, and the [code map](#code-map) says where each piece lives.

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

## The idea

Uchi brings this to Aevum, the network QDay built: one account of digital dollars, and every payment out of it safe by construction. **Before** money moves, you see whose meter, smartcard or JAMB profile it is, read from the biller's own record. **While** the bill is on its way, the dollars wait in `BillEscrow` on Aevum. **After**, the escrow pays out only when the biller has delivered, and the money comes back by itself when it hasn't. The card follows the same rule: each purchase is a hold in `CardHolds`, inside a limit the contract enforces, and an uncharged hold comes back by itself.

Your job becomes: sign once. Sign an invoice and your client pays it. Sign a bill and it is paid or refunded. Sign a limit and the card, a schedule, family or an AI app can pay inside it, and nothing outside it.

**One bill, end to end (our first test payment, 9 Dec):** pick Ikeja Electric, type meter `1111111111111` (a test number), and Uchi answers with the holder's name and the price in dollars, signed for 60 seconds ([`quotes.ts`](packages/services/src/quotes.ts)). One Face ID funds the order on Aevum with no gas ([`BillPaymaster.sol`](packages/contracts/src/BillPaymaster.sol)). The worker buys the token under its own request id, saved before the call ([`fulfil.ts`](packages/services/src/fulfil.ts)), checks that what came back matches what was paid for ([`fulfilment.ts`](packages/core/src/fulfilment.ts)), then releases the escrow: **Delivered, ₦1,000 · 79.9 kWh, token 2636 …7802**. The test meter `1234567890123` makes the biller say no and the money is refunded; `201000000000` stays pending and comes back by itself at its deadline.

<p align="center">
  <a href="https://uchipay.xyz/demo">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/bill-flow-dark.png">
      <img src=".github/assets/bill-flow-light.png" alt="A bill's life: the name check, one passkey signature funds BillEscrow, the worker buys the token, then release to settlement on delivery, refund on failure, or refundExpired by anyone after the deadline." width="92%">
    </picture>
  </a>
  <br><sub><a href="https://uchipay.xyz/demo">Try it on a test meter</a> · <a href=".github/diagrams/bill-flow.mmd">Edit the Mermaid source</a></sub>
</p>

<table>
  <tr>
    <td width="50%"><a href="https://app.uchipay.xyz/pay/electricity"><img src=".github/assets/screen-name-check.jpg" alt="Pay, step 3: Is this them? The holder's name read from Ikeja Electric's own record, before any money moves."></a><br><sub><b>Confirmation of payee:</b> the holder's name from the biller's record, before any money moves</sub></td>
    <td width="50%"><a href="https://mcp.uchipay.xyz"><img src=".github/assets/screen-ai.jpg" alt="AI apps pay within your allowance: add Uchi to Claude or ChatGPT; Aevum refuses anything past the allowance."></a><br><sub><b>AI apps</b> pay only inside the allowance you sign on Aevum</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="https://uchipay.xyz/demo"><img src=".github/assets/screen-demo.jpg" alt="Try Uchi in two minutes: pay a test meter, buy with the card, send an invoice, give an AI app an allowance."></a><br><sub><b>Try it in two minutes:</b> four real things on Aevum's test network</sub></td>
    <td width="50%"><a href="https://uchipay.xyz/status"><img src=".github/assets/screen-status.jpg" alt="Status, from the last 30 minutes of real payments: held now, delivered today, refunded, median time to deliver, each biller's answers, the card's approval time."></a><br><sub><b>Live status</b> from real payments, down to each biller's last answers</sub></td>
  </tr>
</table>

**Who can see and do what.** The theme of this challenge is safe payments, so here is the whole permission table:

| Who | Can | Can't |
|---|---|---|
| You | Pay, sign invoices, set limits, stop any allowance or card in one transaction | Spend past a limit you signed, even by mistake |
| Uchi's worker | Release a funded bill to the one settlement address after delivery, or refund it to you | Send held money anywhere else ([`HeldMoney.sol`](packages/contracts/src/HeldMoney.sol)) |
| Anyone | Call `refundExpired` / `releaseExpired` after the deadline: the money goes back to the payer | Take it themselves |
| An AI app | Pay saved bills and buy with its own card inside its allowance, signing with its own key that only Uchi's worker can derive | Pay a new meter, go over its cap, shop at a kind of shop that's off; each refusal is mined ([`Allowances.sol`](packages/contracts/src/Allowances.sol)) |
| Someone holding your shared card | Buy inside its limit, see its own purchases | See your balance, change the limit ([`card-shares.ts`](packages/services/src/card-shares.ts)) |
| The admin | Pause new money in, move only tokens above what is held | Pause a refund, touch held money |

## Demo video

<p align="center">
  <a href="https://uchipay.xyz/demo"><img src=".github/assets/demo-cover.jpg" alt="Play the Uchi demo: Abu beside a delivered Ikeja Electric receipt and the Uchi test card, over a globe with Nigeria lit" width="88%"></a>
</p>

**Watch on YouTube: https://youtu.be/VlhRsccLvvo** (4:03), or with chapters on [uchipay.xyz/demo](https://uchipay.xyz/demo). Abu introduces Uchi, then uses it on Aevum's test network: an invoice, a bill held until it's delivered, the card, a pay link and Claude inside an allowance, with drawings of how each part works. What the film recorded on Aevum on 11 Dec:

1. **1:47 · Mum's meter, held.** $0.68 waits on Aevum until the token arrives ([`0x1138d4fd…`](https://explorer-test.qday.info/tx/0x1138d4fd029270cfab6cd53ca3416986a60c6e5b74dfc59b31404f679d5b4ec1)).
2. **2:04 · Delivered.** The token arrives and the $0.68 moves on ([`0x4ab47225…`](https://explorer-test.qday.info/tx/0x4ab47225115d5162215468ddcfbab90474a92afa457dca12dfd111e8b72b0528)); at 2:11 the film opens this one on Aevum's explorer.
3. **2:39 · Claude's allowance.** Mum's meter only, up to $0.15 at a time, approved with Touch ID ([`0x0850ae68…`](https://explorer-test.qday.info/tx/0x0850ae684a88cb13aba512bef08dad444d1bc5db9d586ff999b31e37cf6e8f69)).
4. **2:56 · Refused on Aevum.** Claude asks to pay $0.68 and Aevum refuses it, a mined, failed transaction ([`0x78ba28a9…`](https://explorer-test.qday.info/tx/0x78ba28a958dff492eb71ac584190f4d33e3c588555ba43d171bc5919fe886817)); then **Stop** ends the allowance at once ([`0x3aa6b8f6…`](https://explorer-test.qday.info/tx/0x3aa6b8f6ed635c28f5e261d9b9a9788a9562c99b0a6f1504d93173ed0baf6330)).

Then try it yourself on the live app ([uchipay.xyz/demo](https://uchipay.xyz/demo)):

1. **Pay a test meter.** See whose meter it is, pay with Face ID, watch the dollars wait on Aevum until the token arrives. Your first payment makes your account and its gas is paid for you.
2. **Buy with the card.** Make a card with a limit, then a test purchase in "Now be the shop": it is approved only once the hold is mined on Aevum.
3. **Send an invoice.** Sign it with your passkey and share the link; the client pays once, from a wallet, by transfer to the invoice's own address, or with Uchi.
4. **Give an AI app an allowance.** Connect Claude or ChatGPT at [mcp.uchipay.xyz](https://mcp.uchipay.xyz), ask it to pay a saved meter, then ask it to pay a new one: Aevum refuses, and the refusal is on the explorer.
5. **Check it all** on [/status](https://uchipay.xyz/status), read live from real payments, and on the [explorer](https://explorer-test.qday.info/address/0x7ADA31F4106163F15916d0F814b45972050c5e61).

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/system-dark.png">
    <img src=".github/assets/system-light.png" alt="Who pays (you, family abroad, an AI app, a client) reaches Uchi's web app and MCP server, which sends user operations through QDay's bundler to a passkey account on Aevum. The account funds BillEscrow and Allowances; Allowances feeds BillEscrow and CardHolds. The worker buys from billers and releases or refunds; the card gateway answers Lithic only after a hold is mined." width="88%">
  </picture>
  <br><sub><a href=".github/diagrams/system.mmd">Edit the Mermaid source</a> · <a href=".github/diagrams/README.md">How the diagrams are rendered</a></sub>
</p>

Four processes run on one server: the **web app** (Next.js: the app, the payer pages, the MCP server, OAuth), the **worker** (pg-boss queues that buy, requery, release, refund, relay wallet signatures and run schedules), the **card gateway** (answers the card issuer's "approve?" only after the hold is mined) and the **indexer** (Ponder: escrow, hold, allowance, account, paymaster, invoice and tUSD8 events). They share Postgres and talk to Aevum over HTTPS: Aevum has no WebSocket RPC, so everything polls.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/card-flow-dark.png">
    <img src=".github/assets/card-flow-light.png" alt="A card purchase: Lithic asks the gateway, the gateway holds the amount through Allowances into CardHolds, the hold is mined in about 2 seconds, then the gateway approves; a charge captures to settlement, a hold never charged comes back by itself." width="88%">
  </picture>
  <br><sub><a href=".github/diagrams/card-flow.mmd">Edit the Mermaid source</a></sub>
</p>

### Built on Aevum

| Piece | What Uchi does with it | Where |
|---|---|---|
| Aevum testnet (chain 44005, Shanghai EVM, ~1 s blocks) | Every account, hold, refund, allowance and invoice payment | [`chain.ts`](packages/config/src/chain.ts) |
| tUSD8 (FiatToken v2.2) | The only money. `receiveWithAuthorization` (EIP-3009) lets a wallet pay a link or an invoice with one signature that Uchi's relayer sends | [`links.ts`](packages/services/src/links.ts), [`Invoices.sol`](packages/contracts/src/Invoices.sol) |
| QDay bundler + EntryPoint v0.7 | Carries every passkey user operation | [`userop.ts`](packages/chain/src/userop.ts), [`chain.ts`](packages/services/src/chain.ts) |
| ERC-4337 passkey account | `BillAccount`: WebAuthn P-256 signers, ERC-7739 signatures, ERC-7821 batches; never fewer than one passkey | [`BillAccount.sol`](packages/contracts/src/account/BillAccount.sol) |
| Signer paymaster | `BillPaymaster` pays gas only for operations Uchi's server signed, within a time window and a cost cap | [`BillPaymaster.sol`](packages/contracts/src/BillPaymaster.sol) |
| Scoped spending limits | `Allowances`: cap per period, most per spend, lifetime cap, start and end, a Merkle root of allowed bills, allowed kinds of shop | [`Allowances.sol`](packages/contracts/src/Allowances.sol) |
| The explorer | Every status, receipt and refusal in the app links its transaction | [explorer-test.qday.info](https://explorer-test.qday.info) |

OpenZeppelin 5.7's inline `mcopy` calls don't run on Shanghai, so each is replaced by an equivalent Yul copy ([`patches/`](patches), checked by [`MemMove.t.sol`](packages/contracts/test/MemMove.t.sol)), and every build is scanned for post-Shanghai opcodes ([`check-shanghai.mjs`](packages/contracts/scripts/check-shanghai.mjs)).

## Everything Uchi does

<details>
<summary><b>Get paid: invoices</b>: signed with a passkey, paid once, checked by Aevum before any money moves</summary>

Code: [`invoices.ts`](packages/services/src/invoices.ts), [`Invoices.sol`](packages/contracts/src/Invoices.sol), [`InvoiceInboxes.sol`](packages/contracts/src/InvoiceInboxes.sol).

| Step | What happens |
|---|---|
| Make | "New invoice": up to 20 lines and $10,000, due on receipt, in 7, 14 or 30 days, or on a date |
| Sign | "Sign and send with Face ID": an EIP-712 invoice signed by the passkey account, checked on chain through ERC-1271 |
| Pay | The client's page (`/i/<id>`) is a checkout: Face ID with a Uchi account, one signature from any wallet, or a plain transfer to **the invoice's own address** (a CREATE2 address per invoice, with a QR for token, chain and amount). The worker pays the invoice from that address through `Invoices` |
| Guarantees | Paid once, never by its own issuer, never after it is cancelled or replaced; the dollars go straight to the issuer's account. Anything sent above the total, or late, reaches only the issuer |
| After | Reminders 3 days before, on the day, 3 and 7 days after (09:00 Lagos); "Remind now", "Make a corrected copy", "Duplicate", "Cancel invoice"; a PDF with "To pay" and a QR; a monthly statement in Activity |
| AI | `draft_invoice` lets an AI app draft one; only your Face ID signs it |

</details>

<details>
<summary><b>Pay bills back home</b>: six kinds, the holder's name first, held in escrow until delivered</summary>

Code: [`billers.ts`](packages/config/src/billers.ts), [`providers.ts`](packages/config/src/providers.ts), [`fulfil.ts`](packages/services/src/fulfil.ts), [`payment.ts`](packages/core/src/payment.ts).

| Kind | Billers | Sold through | Name checked |
|---|---|---|---|
| Electricity | 12 (Ikeja, Eko, Abuja, Kano, Port Harcourt, Jos, Kaduna, Enugu, Ibadan, Benin, Aba, Yola) | Paybeta | Yes, the meter's holder |
| Airtime | MTN, Airtel, Glo, 9mobile | Paybeta | Network only |
| Data | MTN, Airtel, Glo, 9mobile plans | VTpass | Network only |
| TV | DStv, GOtv, StarTimes, Showmax | VTpass | Yes, the smartcard's holder |
| Exam PINs | WAEC (up to 10 PINs), JAMB | VTpass | JAMB profile |
| Airtime abroad | MTN Ghana, Cameroon, Rwanda, Eswatini (VTpass); Kenya, Uganda, Tanzania, South Africa, Zambia, Malawi (Africa's Talking) | as listed | Network only |

- **Test numbers on every kind** ([`test-numbers.ts`](packages/config/src/test-numbers.ts)): electricity `1111111111111` delivers a token, `1010101010101` is postpaid, `1234567890123` fails and refunds, `201000000000` stays pending and comes back by itself in 3 minutes, `300000000000` gives no answer for 30 s.
- **Payment states** people see: Held, On its way, Delivered, Refunded, Back by itself, Taking longer; each with its clock and its explorer link.
- **After paying**: Save this bill, Pay again, Share receipt (a public `/r/<slug>` receipt), Take it back (a minute past the deadline, if the money isn't back yet).
- **Saved bills**: Rename, Check again (the name is read again from the biller), Ask someone to pay, Tokens, Make a tap sticker, Automatic.
- A provider that stops answering takes down only the billers it sells: the worker probes each every minute and `/status` says what still works through the other ([`provider-health.ts`](packages/services/src/provider-health.ts)).

</details>

<details>
<summary><b>The card</b>: a Lithic virtual card with no balance of its own; each purchase is a hold on Aevum first</summary>

Code: [`apps/gateway`](apps/gateway/src), [`CardHolds.sol`](packages/contracts/src/CardHolds.sol), [`cards.ts`](packages/config/src/cards.ts), [`card-follow.ts`](packages/services/src/card-follow.ts).

| | |
|---|---|
| Get a card | Name it, "Spend up to" per day, week or 30 days, "At most, a purchase", "Until", kinds of shop (subscriptions and apps, groceries and shops, food and drink, travel and transport, everything else), or "Just one purchase". One Face ID puts the limit on Aevum, then Lithic makes the card. Up to 5 cards; gambling and cash are always off |
| A purchase | Lithic asks the gateway; the gateway holds the amount from your account through `Allowances` into `CardHolds` and answers "approve" only once the hold is mined, within 4.5 s of Lithic's 6 s. Measured: 2.0 s median, 3.0 s worst over 20 holds ([`proof.ts`](packages/config/src/proof.ts)) |
| Then | Charged (to settlement), charged less (the rest comes back), a tip inside a 20% margin, cancelled, refunded, or never charged (comes back by itself). "Now be the shop" lets you play the shop with Lithic's simulator |
| Controls | Freeze, Change the limit, Stop this card (ends it on chain and at Lithic), Subscriptions / Stop this shop |
| The number | Shown only inside Lithic's own frame after a fresh Face ID; Uchi never stores or logs a card number (on the test system, the purchase simulator reads it in memory only) |
| Share it | "Share this card" makes a private link; the person at home taps "Keep this card on this phone" and spends inside its limit without seeing your balance |
| Declines | Each has its reason: over the limit, over the most per purchase, a kind of shop that's off, not enough dollars, frozen, stopped, Aevum late, and more ([`card.ts`](packages/core/src/card.ts)) |

</details>

<details>
<summary><b>Others pay for you</b>: pay links, tap stickers, any wallet, auto top-ups</summary>

Code: [`links.ts`](packages/services/src/links.ts), [`wallet.ts`](apps/web/components/app/links/wallet.ts), [`autotopup.ts`](packages/services/src/autotopup.ts), [`relay.ts`](packages/services/src/relay.ts).

- **Pay links (`/p/<id>`)**: the person at home sets up the bill with the name checked and taps "Ask someone to pay"; the link is open 72 h, one payer at a time. The payer abroad sees who asks, the verified name and the amount, and pays with Face ID or "Pay from a wallet".
- **Any wallet**: browser wallets (EIP-6963), phone wallets (WalletConnect) and deep links for MetaMask, Trust, Coinbase Wallet and OKX. The wallet adds Aevum, signs tUSD8's `ReceiveWithAuthorization` once, and Uchi's relayer sends it: the payer needs no gas.
- **Tap stickers (`/t/<id>`)**: an NFC sticker written from Chrome on Android (or a printed QR) for electricity, airtime, data and TV; tapping it opens the bill ready to pay.
- **Auto top-ups**: monthly, weekly, every two weeks, or "n days before it's due" for TV, inside an allowance on Aevum; a heads-up 24 h before each run, Pause, Run the next one now, Stop.
- **Send**: dollars to any Aevum address; **Add money**: your address and QR, plus starter test dollars once per account.

</details>

<details>
<summary><b>AI apps</b>: Claude, ChatGPT and other MCP clients pay inside an allowance Aevum enforces</summary>

Code: [`server.ts`](apps/web/lib/server/mcp/server.ts), [`agents.ts`](packages/services/src/agents.ts), [`agent-pay.ts`](packages/services/src/agent-pay.ts), [`oauth.ts`](packages/services/src/oauth.ts), the guide at [mcp.uchipay.xyz](https://mcp.uchipay.xyz) ([`page.tsx`](apps/web/app/ai/page.tsx)).

| | |
|---|---|
| Connect | Uchi is its own OAuth 2.1 server for `https://mcp.uchipay.xyz/mcp` (Streamable HTTP): PKCE S256, client metadata documents or registration, rotating refresh tokens; a refresh token used twice ends the connection and stops the allowance on chain |
| Allow | On `/connect` you pick the saved bills it may pay, "Up to" per period, "At most, at a time", an end date (90 days at most) and optionally "A card of its own", then "Allow with Face ID". Or "Read only, no paying" |
| Tools | `list_services`, `verify_recipient`, `quote`, `pay_bill`, `order_status`, `cancel_bill`, `card_purchase`, `my_allowance`, `my_bills`, `my_payments`, `draft_invoice`, `my_invoices`; the chat card also uses `allowance_view`, `allowance_stop`, `purchase_status` |
| On chain | Each allowance gets its own agent key, derived when it signs from a seed only the worker holds and never stored. Every payment it asks for is a `payBillWithSig` or `holdWithSig` that `Allowances` checks; a new meter or an amount over the cap is a mined, refused transaction |
| In the chat | An MCP Apps card shows the bill, its status to Delivered, and Stop: one tap revokes the allowance on Aevum and closes its card. The model never sees a card number or a full meter number; provider text reaches it as data fields |
| Where | Guides for Claude, ChatGPT, Claude Code (a plugin marketplace), Codex, Cursor, VS Code and Gemini CLI |

</details>

<details>
<summary><b>The app around it</b>: Home, Activity, Autopay, Settings, three languages, status</summary>

- **Places** ([`shell.tsx`](apps/web/components/app/shell.tsx)): Home (Pay a bill, Add money, Send, Card, Get paid), Pay, Bills, Card, Invoices, Activity (tabs, filters, CSV, monthly statement PDF), Autopay (AI apps, auto top-ups), Settings (account, devices, email and push notices, data export, delete account).
- **Passkeys**: the account is made with your first payment; add more devices with a code; delete leaves your dollars on chain.
- **Languages**: English, French and Swahili, every screen and email ([`packages/i18n`](packages/i18n/src)).
- **Status** ([uchipay.xyz/status](https://uchipay.xyz/status)): what's held now, delivered and refunded today, median time to deliver, every biller's last answers, the card's approval times, Aevum's block gap, and the contracts.
- **When Aevum stops making blocks**, Pay, Send, invoice payments and card making are refused up front with a band saying since when, so nothing is signed that could only wait ([`paused-banner.tsx`](apps/web/components/app/paused-banner.tsx)).
- **Ops console** (operators only, passkey step-up): biller and card switches, alarms for the reserve, the paymaster deposit, gas per lane and provider float.

</details>

## Under the hood

<details>
<summary><b>Held money has two ways out</b>: the payer, or one settlement address fixed at deploy</summary>

[`HeldMoney.sol`](packages/contracts/src/HeldMoney.sol) is the base of `BillEscrow` and `CardHolds`. `SETTLEMENT` and `RESERVE` are immutable. `release` pays settlement; `refund` pays the payer; `refundExpired` and `releaseExpired` are open to anyone once the deadline passes. Pausing stops new money in, never a give-back. The admin's `sweepExcess` can move only tokens above `totalHeld`. A refund after delivery comes from the reserve within a 30-day window. Limits are capped by immutable ceilings. Five invariants check these with random call sequences ([`Invariants.t.sol`](packages/contracts/test/Invariants.t.sol)).

</details>

<details>
<summary><b>A biller is never paid twice, and never paid for the wrong thing</b></summary>

[`fulfil.ts`](packages/services/src/fulfil.ts) and [`fulfilment.ts`](packages/core/src/fulfilment.ts). An attempt row with a unique request id is committed as `dispatching` before the provider is called, so after a crash an attempt is only ever asked about, never sent again. One live attempt per payment (a partial unique index). The answer is compared with what was paid for (reference, number, naira, token) and the escrow is released only when they match; a mismatch raises an alarm and keeps the money held. A pending answer climbs a requery ladder; the deadline sends the money back. After a refund a late check runs every 10 minutes for 24 h in case the bill arrived anyway.

</details>

<details>
<summary><b>Every transaction is sent once, in order, and followed to the end</b></summary>

[`lanes.ts`](packages/services/src/lanes.ts): each signing key is a lane with a Postgres advisory lock and one transaction in flight. The signed bytes and hash are saved before broadcast; a stuck send is re-sent with the same bytes, bumped 15% at most three times, then the lane stops and alarms. Done means two confirmations. An operation's deadline counts from the later of the latest block and the server's clock, because Aevum's public RPC can lag.

</details>

<details>
<summary><b>The card answers inside the issuer's window</b></summary>

[`decide.ts`](apps/gateway/src/decide.ts), [`relayers.ts`](apps/gateway/src/relayers.ts). The gateway is its own process, never behind a web deploy or a shared queue. It checks Lithic's webhook signature, decides within 4.5 s, and sends the hold through one of four relayer lanes (each quarantined if a send isn't mined in 15 s). Any error declines. If the hold isn't mined in time the purchase declines as `aevum-late`, and the hold, if it lands later, comes back by itself. The worker's card sweep compares every open purchase with Lithic every 15 s.

</details>

<details>
<summary><b>An allowance is one contract's promise</b></summary>

[`Allowances.sol`](packages/contracts/src/Allowances.sol): no admin. A spender (an AI app's key, a schedule, a card) can pay only into `BillEscrow` or hold in `CardHolds`, never to an address. Each spend checks the period cap, the most per spend, the lifetime cap, the start and end, the bill against a Merkle root of allowed bills, and the shop kind against allowed bits. `revoke`, `revokeAsSpender` (Stop from the chat) and `closeEnded` end it. Bills and card purchases of one allowance share one budget.

</details>

<details>
<summary><b>Keys, privacy and data</b></summary>

- Passkeys never leave the device; the account checks P-256 signatures on chain ([`passkey.ts`](packages/chain/src/passkey.ts)).
- Each AI app's allowance and each card signs with its own key, derived when needed from a master seed that only the worker (AI apps) or the gateway (cards) holds; the web knows only the public parent key, and no private key is stored ([`agent-keys.ts`](packages/services/src/agent-keys.ts), [`card-keys.ts`](packages/services/src/card-keys.ts)).
- Tokens are stored encrypted and never appear on public pages; receipts mask numbers.
- Postgres holds 50 tables in one schema ([`schema.ts`](packages/db/src/schema.ts)); request and answer shapes are zod contracts ([`packages/api`](packages/api/src/index.ts)).
- Every operator change is prepared, then signed with the operator's own passkey over that one change and run once from its stored row ([`ops.ts`](packages/services/src/ops.ts)).

</details>

<details>
<summary><b>Invoices are checked before they are paid</b></summary>

[`Invoices.sol`](packages/contracts/src/Invoices.sol) has no owner, roles or pause. `pay` and `payWithAuthorization` check the issuer's EIP-712 signature through ERC-1271 first, refuse a second payment, a cancelled or replaced invoice, and a payer who is the issuer. [`InvoiceInboxes.sol`](packages/contracts/src/InvoiceInboxes.sol) gives each invoice a CREATE2 address; money sent there can only pay that invoice or be swept to its issuer. The worker watches the inboxes and pays as soon as the total arrives ([`invoice-inbox.ts`](packages/services/src/invoice-inbox.ts)).

</details>

## How Uchi meets the hackathon

> "Each team delivers one complete stablecoin payment flow running on Aevum Testnet." ([QDay](https://qday.io/builder-challenge))

Uchi's complete flow: quote a bill with the holder's name → fund `BillEscrow` in tUSD8 with one passkey signature and no gas → the biller delivers and the escrow releases, or it refunds by itself. The same account receives invoice payments and backs the card.

| Requirement or criterion (verbatim) | How Uchi meets it | Check it |
|---|---|---|
| "A public GitHub repository link containing your clean, readable code." | This repository, MIT | [LICENSE](LICENSE) |
| "Evidence that your application utilizes the QDay infrastructure (such as smart contracts, ERC-8004, QDay dapps)." | 8 contracts on Aevum, QDay's bundler and EntryPoint v0.7, tUSD8's EIP-3009 and ERC-1271 | [Contracts](#contracts-on-aevum-testnet), [transactions](#transactions) |
| "A functional demo, prototype interface, or access to the packaged Docker image executing the application logic." | Live at [app.uchipay.xyz](https://app.uchipay.xyz), with test numbers built in; Dockerfiles in [`infra/`](infra) | [uchipay.xyz/demo](https://uchipay.xyz/demo) |
| "A brief overview explaining the problem your application solves, its system architecture, the core workflows, and a list of technologies used." | This README | [The problem](#the-problem), [How it works](#how-it-works) |
| **User Experience & Presentation (15)** | Face ID, no seed phrase, no gas; the account is made by the first payment; every waiting state shows its clock; plain-language refusals with their fix; phone and desktop; English, French, Swahili | [Open the app](https://app.uchipay.xyz) |
| **Demo Clear and well-structured (10)** | A delivered meter, a refund, a card hold, an invoice paid once, an AI app refused on chain, each with its explorer link | [Demo video](#demo-video) |
| **Comprehensive documentation (10)** | This README: architecture diagrams, every contract and transaction, environment variables, limits | [Run it locally](#run-it-locally), [Honest limits](#honest-limits) |
| **Innovation and originality (20)** | An escrow that refunds itself and that anyone can trigger; pay-for-me set up at home with the name check; a card whose every purchase is a hold on chain; AI apps paying inside a contract's allowance | [Under the hood](#under-the-hood) |
| **Technical quality and platform integration (15)** | Uchi's own ERC-4337 passkey account built for Shanghai, a signer paymaster, scoped allowances with caps and expiry, idempotent fulfilment, send lanes, 122 contract tests and 8 fork tests on real tUSD8 | [Tests](#tests-and-ci) |
| **Real-world utility and market potential (15)** | Real billers and a real card issuer in their test systems; a person pays $0 to Uchi; on mainnet the revenue is biller commission (VTpass pays API resellers a commission on every sale) and card interchange | [The problem](#the-problem) |
| **Safety, trust and controls (15)** | Held money has two ways out; refunds can't be paused; allowances with caps, allowed bills, shop kinds and end dates; Stop in one tap; refusals mined on chain; card numbers only in the issuer's frame | [Who can see and do what](#the-idea) |

### The tracks Uchi enters

| Track | The starter kit's own words | Where it is in Uchi |
|---|---|---|
| **Invoice Payments** | "An order id is an invoice id." | Real invoices signed with a passkey (EIP-712, ERC-1271), paid once, by wallet, by transfer to the invoice's own address or with Uchi: [`Invoices.sol`](packages/contracts/src/Invoices.sol), [`InvoiceInboxes.sol`](packages/contracts/src/InvoiceInboxes.sol), `/i/<id>`. Every bill is also an escrow order with its own id |
| **Confirmation of Payee** | "Check who you're paying before you sign." | The holder's name comes from the biller's own record before any money moves; its hash is part of the signed order, checked again when a link opens and before automatic or AI payments ([`name-check.ts`](packages/services/src/name-check.ts), [`quotes.ts`](packages/services/src/quotes.ts)). The payee is a meter or a smartcard, not an address, so ERC-8004 doesn't apply |
| **Decentralized Payments** | "Gasless checkout (EIP-3009 + relayer) works today. Account abstraction is on its way to this kit." | Pay links paid from any wallet with one `ReceiveWithAuthorization` relayed by Uchi; passkey accounts with sponsored gas; refunds that need nobody; a card that spends tUSD8 itself through on-chain holds |
| **Native AI Assistants** | "a script that signs and pays without a browser, the starting point for an agent." | An MCP server with OAuth, an in-chat card, a per-grant agent key and an on-chain allowance that refuses what it doesn't allow: [`server.ts`](apps/web/lib/server/mcp/server.ts), [`Allowances.sol`](packages/contracts/src/Allowances.sol) |

## Proof

### Contracts on Aevum testnet

Deployed fresh on 9–10 Dec 2026 by Uchi's deployer and verified on the explorer. Addresses also live in [`deployments.ts`](packages/config/src/deployments.ts). Pre-existing: EntryPoint v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032`, tUSD8 [`0x4565…3483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483).

| Contract | What it does | Address | Created in |
|---|---|---|---|
| BillEscrow | Holds a bill's money until the biller delivers, or sends it back | [`0x7ADA…5e61`](https://explorer-test.qday.info/address/0x7ADA31F4106163F15916d0F814b45972050c5e61) | [`0xed82314d…`](https://explorer-test.qday.info/tx/0xed82314d9611f8f0ecefea2366920049e7765cf753a3602d2ee19f6d9c08dc8e) |
| CardHolds | Holds each card purchase before the issuer hears yes; charges, returns, refunds | [`0x1a99…Ca48`](https://explorer-test.qday.info/address/0x1a99Df105382B56faB7d8FBfDF1c83363429Ca48) | [`0xf932b052…`](https://explorer-test.qday.info/tx/0xf932b0524a458b508808dc82f37239675798a8c0347ad61f0a3ba72e1607b1a6) |
| Allowances | The limits a person signs once, for AI apps, schedules and cards | [`0xAee5…8A5e`](https://explorer-test.qday.info/address/0xAee57e0277C445338fC9300D205bd1C57F7F8A5e) | [`0xaba5d4e5…`](https://explorer-test.qday.info/tx/0xaba5d4e52e6cef66441b541b89aee1c5fe9baa130feffaaeadf1a47331184ea4) |
| Invoices | Pays a signed invoice once, straight to its issuer | [`0x7E14…540E`](https://explorer-test.qday.info/address/0x7E148e0aa10F6B6005504DD1FA186d1513a5540E) | [`0xa4932c2e…`](https://explorer-test.qday.info/tx/0xa4932c2e9b5fbf3ade98c95cb3324b91641e0c78df03eed23f153fb825d0d424) |
| InvoiceInboxes | Gives each invoice its own address that can only pay it | [`0x07b2…630b`](https://explorer-test.qday.info/address/0x07b29Af25B4e9f0E3173f02F5975a64cFd50630b) | [`0x54a11939…`](https://explorer-test.qday.info/tx/0x54a119397af747940fed00691fce25282406ecc50fb585b6253820ab8c27ff8d) |
| BillAccountFactory | Makes each person's passkey account in one call | [`0x2b79…E8F5`](https://explorer-test.qday.info/address/0x2b79d634F523ec211356DEf8740aA433ea37E8F5) | [`0x832d02c3…`](https://explorer-test.qday.info/tx/0x832d02c3c0570f7e08cf8d60daf96ed9a0418567b80e1be56e51c6be94687d85) |
| BillAccount (implementation) | The passkey account every person's account copies | [`0x9C42…CDdc`](https://explorer-test.qday.info/address/0x9C4258F5C3a90901E629f264B631c322e2B1CDdc) | [`0x832d02c3…`](https://explorer-test.qday.info/tx/0x832d02c3c0570f7e08cf8d60daf96ed9a0418567b80e1be56e51c6be94687d85) |
| BillPaymaster | Pays the gas of operations Uchi signed for | [`0xAa02…8792`](https://explorer-test.qday.info/address/0xAa02AC45865E70052Ba9D96448d2839006438792) | [`0x2f2d936e…`](https://explorer-test.qday.info/tx/0x2f2d936ec5978ca3a107dfe19fb3442bc9842f0facdc060f873fe4628697859b) |

### Transactions

Real transactions on Aevum testnet from the contract walks ([`walk-44005.json`](packages/contracts/deploy/walk-44005.json)) and the live app. A refusal is a mined, failed transaction: Aevum itself said no.

| When (2026) | What it did | Transaction |
|---|---|---|
| 9 Dec | A bill funded and held in the escrow | [`0xf92b30a7…`](https://explorer-test.qday.info/tx/0xf92b30a73e9785381253e7c55f34474f8bbc9ead5b8f65ac6c111b556eb9f41e) |
| 9 Dec | The biller delivered; the escrow released | [`0x5ad03fd6…`](https://explorer-test.qday.info/tx/0x5ad03fd60135a476ceb8073dd07d4370908d19d95ba73f37746da387255cd3eb) |
| 9 Dec | The biller failed; the money went back | [`0x88e1bb2c…`](https://explorer-test.qday.info/tx/0x88e1bb2cdd27c31ca7f2999cecffb931145340919f321912b6b1ff0d9760986d) |
| 9 Dec | No answer by the deadline; sent back by `refundExpired` | [`0x7ea2e27f…`](https://explorer-test.qday.info/tx/0x7ea2e27f3e3eb0e3d072f6ad5b8595c4e88a830aedd19cc33fc6d4e27fa16295) |
| 9 Dec | A card purchase held on chain before approval | [`0x500bad6a…`](https://explorer-test.qday.info/tx/0x500bad6a33bbb805913fb98fade8bad5d8203fbcc8b738980be67fa995bcdc41) |
| 9 Dec | An uncharged card hold came back by itself | [`0x2f84cda0…`](https://explorer-test.qday.info/tx/0x2f84cda05e14d176e49aab58888dcd189a721852093e5dbfe85111bc741b6477) |
| 10 Dec | A passkey account made by its first operation, gas paid by the paymaster | [`0x366447ba…`](https://explorer-test.qday.info/tx/0x366447bab9212428c4bb54b74791605729225cc3c89ddcf6ad49ca9f4cb5d0e9) |
| 10 Dec | A family member's wallet paid a pay link with one EIP-3009 signature, relayed by Uchi | [`0x919a8528…`](https://explorer-test.qday.info/tx/0x919a8528ea9ecb935ce7c505d71bed2a5135d897e6e048c1e305096a5b0ffdf5) |
| 10 Dec | An AI app tried a meter its allowance doesn't list: refused | [`0xddaa3513…`](https://explorer-test.qday.info/tx/0xddaa35133b242508de256700790f74fde202f7bdd32993ed37e90e3b42d3c61c) |
| 10 Dec | An AI app went over its allowance: refused | [`0x0d5674ce…`](https://explorer-test.qday.info/tx/0x0d5674ce83471b9006674bf35afcc9282c8aef1d79677e16ab93d2b53c9260b5) |
| 10 Dec | An AI app's card at a kind of shop that's off: refused | [`0xc5e6c47c…`](https://explorer-test.qday.info/tx/0xc5e6c47c183b3f68e49ab285c6aed34f3b39d487e551e72e8ed4400d119fa060) |
| 10 Dec | Stop pressed in the chat: the allowance revoked | [`0xbc11b400…`](https://explorer-test.qday.info/tx/0xbc11b400ea49f5420f673da04b62584e0c08c91f80681115a95cb01d3480ebf2) |
| 10 Dec | An invoice paid once, after Aevum checked the passkey's signature | [`0xb22ef405…`](https://explorer-test.qday.info/tx/0xb22ef40567573f0d657a560981f8b25faf266b948f4733a497bd23d9cc6776c0) |
| 10 Dec | The same invoice paid again: refused, nothing moved | [`0x3d9ac9c7…`](https://explorer-test.qday.info/tx/0x3d9ac9c748b158106ff73a47012b48de4dc119211b6c895559df4f1648ea6245) |
| 10 Dec | A cancelled invoice paid: refused, nothing moved | [`0x01a19b2c…`](https://explorer-test.qday.info/tx/0x01a19b2c3067375a40582e9e863a7dbb09af30bd30d2b30a81fcf0bcaaaa9308) |

The 9 Dec bill and card transactions ran on the first deployment of the money contracts, which were redeployed on 10 Dec with the accounts kept; every later payment, including the app's own, is on the addresses above. Live numbers from real payments: [uchipay.xyz/status](https://uchipay.xyz/status).

### Tests and CI

- **Contracts:** 122 tests pass (unit, fuzz at 256 runs, and 5 invariants over random call sequences): `pnpm --filter @uchi/contracts test`. Plus 8 fork tests against Aevum testnet with the real tUSD8 and EntryPoint: `test:fork` ([`Aevum.t.sol`](packages/contracts/test/fork/Aevum.t.sol)).
- **TypeScript:** 72 `node:test` tests for the money maths, the payment, link, invoice and card state machines, the fulfilment rules, the availability graph, passkey encoding and the provider answer mappings.
- **CI** ([`ci.yml`](.github/workflows/ci.yml)): Biome, the words check, typecheck and every test, the build with the Shanghai opcode scan; the fork tests; a Docker build of the web image with a health smoke test; and gitleaks over the whole history.

## Code map

```
apps/
  web/        Next.js: landing, app (app.), payer pages /p /t /c /i, MCP server (mcp.), OAuth, status, receipts
  worker/     pg-boss queues: fulfil, sweep, relay, card-follow, card-sweep, auto, emails, push, upkeep
  gateway/    the card's authorization server for Lithic: hold first, answer within 4.5 s
  indexer/    Ponder: contract events into Postgres
packages/
  contracts/  Solidity + Foundry: BillEscrow, CardHolds, Allowances, Invoices, InvoiceInboxes, BillAccount, BillPaymaster
  config/     chain, hosts, billers, countries, limits, timings, deployments, proof (every constant lives here)
  core/       pure rules: payment and link states, fulfilment checks, invoices, cards, schedules, the availability graph
  services/   the server's work: quotes, pay, fulfil, links, cards, invoices, agents, OAuth, lanes, emails, status
  chain/      passkey signatures, ERC-4337 user operations, ABIs
  providers/  Paybeta, VTpass, Africa's Talking, exchange rates
  issuers/    Lithic: cards, details sessions, webhooks
  db/         Drizzle schema (50 tables) and migrations
  api/        zod request and answer contracts
  i18n/       every word people see, in English, French and Swahili
infra/        Dockerfiles for web, worker, gateway, indexer
scripts/      local dev helper
patches/      OpenZeppelin 5.7 without mcopy, for Shanghai
```

**Read first:** [`BillEscrow.sol`](packages/contracts/src/BillEscrow.sol) · [`Allowances.sol`](packages/contracts/src/Allowances.sol) · [`fulfil.ts`](packages/services/src/fulfil.ts) · [`decide.ts`](apps/gateway/src/decide.ts) · [`server.ts`](apps/web/lib/server/mcp/server.ts) · [`invoices.ts`](packages/services/src/invoices.ts) · [`payment.ts`](packages/core/src/payment.ts)

## Run it locally

Needs Node 24 and pnpm 11 (through Corepack); Foundry 1.8 for the contracts.

```bash
git clone --recurse-submodules https://github.com/Blockchain-Oracle/uchi && cd uchi
pnpm install
pnpm run ci                                   # Biome, the words check, typecheck, every test, build
pnpm --filter @uchi/contracts test            # contract unit, fuzz and invariant tests
pnpm --filter @uchi/contracts test:fork       # against Aevum testnet (public RPC)
```

These need no account. To run the app (`pnpm dev`, web on http://localhost:3300) it needs Postgres and the settings below; each provider key comes from that provider's own sandbox sign-up.

| Setting | Turns on |
|---|---|
| `DATABASE_URL` | Postgres for web, worker and gateway |
| `AEVUM_RPC_URL` | Aevum's RPC (defaults to `https://rpc-test.qday.info`) |
| `QUOTER_KEY`, `PAYMASTER_SIGNER_KEY` | Signing quotes and sponsoring gas (web) |
| `FULFILLER_KEY`, `REFUNDER_KEY`, `RELAYER_KEY`, `TREASURY_KEY`, `SETTLEMENT_KEY`, `CARD_SETTLER_KEY` | The worker's send lanes |
| `CARD_RELAYER_1_KEY` … `CARD_RELAYER_4_KEY`, `CARD_KEY_MASTER`, `CARD_KEYS_XPUB` | The card gateway's hold lanes and per-card keys |
| `AGENT_KEY_MASTER`, `AGENT_KEYS_XPUB` | Per-allowance keys for AI apps and schedules |
| `SECRETS_KEY` | Encrypting tokens and keys at rest |
| `PAYBETA_API_KEY`, `PAYBETA_ENV` | Nigerian electricity and airtime |
| `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`, `VTPASS_ENV` | Nigerian data, TV, exam PINs; airtime in four countries |
| `AFRICASTALKING_API_KEY`, `AFRICASTALKING_USERNAME`, `AFRICASTALKING_ENV`, `AFRICASTALKING_CALLBACK_SECRET` | Airtime in six countries |
| `LITHIC_API_KEY`, `LITHIC_ENV` | The card |
| `RESEND_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Email and web push |
| `GOTENBERG_URL` | Invoice and statement PDFs |
| `APP_ORIGIN`, `SITE_ORIGIN`, `WEBAUTHN_RP_ID`, `MCP_ENDPOINT` | Hosts and the passkey domain |

Contracts: `pnpm --filter @uchi/contracts deploy:dry`, then `deploy:aevum` (writes [`deployments.ts`](packages/config/src/deployments.ts)); `walk` runs every path on Aevum and records it.

## Honest limits

- **Test network, test systems.** Everything runs on Aevum testnet with tUSD8, and every provider is in its sandbox: Paybeta and VTpass for Nigeria, Africa's Talking for six countries, Lithic for the card (its shop is Lithic's simulator: no plastic, no Apple or Google Pay). Nothing real is bought.
- **Sandboxes have bad days.** From 10 Dec at about 13:45 WAT VTpass's sandbox answered name checks and payments with a system error; electricity and Nigerian airtime moved to Paybeta, and `/status` names whatever is down. Africa's Talking's sandbox never confirms a top-up, so in its six countries a test payment comes back by itself at its deadline.
- **Aevum's public RPC can lag** by seconds or minutes; a card purchase then declines as `aevum-late` and its hold comes back. When Aevum stops making blocks, new payments are refused up front.
- **Starter dollars are small.** A new account gets $0.35 of test dollars once; QDay's faucet (Discord `#faucet`) gives 5 tUSD8 per account.
- **Names are checked** for Nigerian meters, TV smartcards and JAMB; elsewhere only the network is known.
- **An allowance's lifetime cap** isn't restored when a late card hold comes back (only the period's budget is); "Change the limit" grants it again.
- **No phone app yet**: the web app is a PWA with web push.

## Licence

MIT, see [LICENSE](LICENSE). What Uchi builds on, with licences, is in [CREDITS.md](CREDITS.md).
