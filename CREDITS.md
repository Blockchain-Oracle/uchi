# Credits

Uchi is built for the QDay Aevum Builder Challenge #1. Everything here was written for this entry after the challenge began, except what is listed below.

## Code and designs we build on

| What                                                                                                                            | Where it comes from                                                              | Licence                   | How we use it                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------ |
| The escrow's shape (an operator that can only send money to the payer or one fixed settlement address, refund after a deadline) | [Coinbase Commerce Payments Protocol](https://github.com/base/commerce-payments) | MIT                       | The idea behind `BillEscrow`; our contract is written from scratch |
| OpenZeppelin Contracts 5.7 (accounts, signers, access control)                                                                  | [OpenZeppelin](https://github.com/OpenZeppelin/openzeppelin-contracts)           | MIT                       | Imported by the contracts                                          |
| Fonts: Geist, Geist Mono, Doto                                                                                                  | Vercel; Google Fonts                                                             | SIL Open Font License 1.1 | Self-hosted with `next/font`                                       |

## Services

Bills are paid on providers' test systems ([VTpass sandbox](https://sandbox.vtpass.com)); money moves on Aevum testnet in test dollars (tUSD8). Nothing real is bought.
