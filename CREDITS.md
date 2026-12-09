# Credits

Uchi is built for the QDay Aevum Builder Challenge #1. Everything here was written for this entry after the challenge began, except what is listed below.

## Code and designs we build on

| What                                                                                                                            | Where it comes from                                                                                           | Licence                             | How we use it                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------ |
| The escrow's shape (an operator that can only send money to the payer or one fixed settlement address, refund after a deadline) | [Coinbase Commerce Payments Protocol](https://github.com/base/commerce-payments)                              | MIT                                 | The idea behind `BillEscrow`; our contract is written from scratch |
| OpenZeppelin Contracts 5.7 (accounts, signers, access control)                                                                  | [OpenZeppelin](https://github.com/OpenZeppelin/openzeppelin-contracts)                                        | MIT                                 | Imported by the contracts                                          |
| Fonts: Inter, Inter Tight, Geist Mono                                                                                           | Rasmus Andersson; Vercel; Google Fonts                                                                        | SIL Open Font License 1.1           | Self-hosted with `next/font`                                       |
| World map (Natural Earth 1:110m)                                                                                                | [world-atlas](https://github.com/topojson/world-atlas) from [Natural Earth](https://www.naturalearthdata.com) | ISC; Natural Earth is public domain | The globe on the home page                                         |
| Map drawing                                                                                                                     | [d3-geo](https://github.com/d3/d3-geo), [topojson-client](https://github.com/topojson/topojson-client)        | ISC                                 | Projects the globe on the server                                   |
| Biller and network logos                                                                                                        | Each company's own mark                                                                                       | Trademarks of their owners          | Shown only to name the biller you pay                              |
| QDay logo                                                                                                                       | [QDay wiki](https://github.com/qday-io/qday-wiki)                                                             | QDay's mark                         | "Built on Aevum by QDay"                                           |

## Services

Bills are paid on providers' test systems ([VTpass sandbox](https://sandbox.vtpass.com)); money moves on Aevum testnet in test dollars (tUSD8). Nothing real is bought.
