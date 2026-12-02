/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/pfwa_markets.json`.
 */
export type PfwaMarkets = {
  "address": "12qdJhURJzqZXXPJEJwJzBAe4c5n87jbYahXYzkc3AX5",
  "metadata": {
    "name": "pfwaMarkets",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "PFWA bonding curve prediction markets on Solana"
  },
  "instructions": [
    {
      "name": "buy",
      "docs": [
        "Buy exactly `shares` raw units (1 share = 1,000,000) of an option, paying at most `max_lamports` in total."
      ],
      "discriminator": [
        102,
        6,
        61,
        18,
        1,
        218,
        235,
        234
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "buyer",
          "writable": true,
          "signer": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "option",
          "type": "u8"
        },
        {
          "name": "shares",
          "type": "u64"
        },
        {
          "name": "maxLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "buyExactIn",
      "docs": [
        "Spend at most `lamports` (fees included) on an option, for at least `min_shares`. Only what the shares cost",
        "is taken. For pay-from-any-chain, where the amount to spend is what arrived."
      ],
      "discriminator": [
        250,
        234,
        13,
        123,
        213,
        156,
        19,
        236
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "buyer",
          "writable": true,
          "signer": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "option",
          "type": "u8"
        },
        {
          "name": "lamports",
          "type": "u64"
        },
        {
          "name": "minShares",
          "type": "u64"
        }
      ]
    },
    {
      "name": "buyback",
      "docs": [
        "Resolver or admin: send `lamports` from the buyback vault into Relay, to buy $PFWA on Robinhood Chain. The",
        "program builds the deposit itself; the caller supplies only Relay's request id from its quote, which fixes",
        "the destination. The SOL can only go to the Relay accounts in the config, and exactly `lamports` must leave."
      ],
      "discriminator": [
        106,
        117,
        64,
        30,
        56,
        69,
        7,
        45
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107
                ]
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "relayProgram"
        },
        {
          "name": "relayConfig"
        },
        {
          "name": "relayVault",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "lamports",
          "type": "u64"
        },
        {
          "name": "requestId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "claim",
      "docs": [
        "Collect a position after settlement and close it (its rent comes back too). A winning position gets its promise",
        "plus its share of the pot beyond every promise; on a void market every position gets back its share of the",
        "pot by what it paid in; a losing position just closes."
      ],
      "discriminator": [
        62,
        198,
        214,
        193,
        213,
        159,
        108,
        210
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "owner",
          "writable": true,
          "signer": true
        }
      ],
      "args": [
        {
          "name": "option",
          "type": "u8"
        }
      ]
    },
    {
      "name": "claimCreatorFees",
      "docs": [
        "Anyone: send a market's accrued creator fees to its fee recipient."
      ],
      "discriminator": [
        0,
        23,
        125,
        234,
        156,
        118,
        134,
        89
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "feeRecipient",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "closePosition",
      "docs": [
        "Close an empty position (everything sold) to get its rent back."
      ],
      "discriminator": [
        123,
        134,
        81,
        0,
        49,
        68,
        98,
        98
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "owner",
          "writable": true,
          "signer": true
        }
      ],
      "args": [
        {
          "name": "option",
          "type": "u8"
        }
      ]
    },
    {
      "name": "createMarket",
      "docs": [
        "Anyone: open a market, paying the creation fee (split like the protocol fee)."
      ],
      "discriminator": [
        103,
        226,
        97,
        235,
        200,
        188,
        251,
        254
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "config.market_count",
                "account": "config"
              }
            ]
          }
        },
        {
          "name": "creator",
          "writable": true,
          "signer": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "marketParams"
            }
          }
        }
      ]
    },
    {
      "name": "createRelayerMarket",
      "docs": [
        "Resolver or admin: open a market with no creation fee. Its creator fees go to the treasury."
      ],
      "discriminator": [
        109,
        22,
        145,
        195,
        137,
        133,
        9,
        196
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "config.market_count",
                "account": "config"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "marketParams"
            }
          }
        }
      ]
    },
    {
      "name": "dispute",
      "docs": [
        "Anyone: dispute a proposal within the dispute window by posting the bond. The admin then settles the market."
      ],
      "discriminator": [
        216,
        92,
        128,
        146,
        202,
        85,
        135,
        73
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "disputer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "finalize",
      "docs": [
        "Anyone: settle a market on its proposed outcome once the dispute window has passed with no dispute."
      ],
      "discriminator": [
        171,
        61,
        218,
        56,
        127,
        115,
        12,
        217
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "treasury",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "initialize",
      "docs": [
        "One-time setup. The signer becomes the admin and funds the buyback vault's rent."
      ],
      "discriminator": [
        175,
        175,
        109,
        31,
        13,
        152,
        155,
        237
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "buybackVault",
          "docs": [
            "The $PFWA buyback vault: a system account only this program can sign for."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "docs": [
            "Only the wallet that controls program updates can set the program up, so nobody can claim it first."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "program",
          "address": "12qdJhURJzqZXXPJEJwJzBAe4c5n87jbYahXYzkc3AX5"
        },
        {
          "name": "programData"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "configParams"
            }
          }
        }
      ]
    },
    {
      "name": "lowerCreatorFee",
      "docs": [
        "Creator or admin: lower a market's creator fee. It can never go up."
      ],
      "discriminator": [
        42,
        59,
        119,
        113,
        82,
        107,
        20,
        214
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "newFeeBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "propose",
      "docs": [
        "Propose the outcome (an option, or `INVALID`). The resolver or admin can do it at any time; the creator once",
        "the market has ended. Trading stops while the proposal stands."
      ],
      "discriminator": [
        93,
        253,
        82,
        168,
        118,
        33,
        102,
        90
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": "u8"
        }
      ]
    },
    {
      "name": "sell",
      "docs": [
        "Sell `shares` raw units back to the curve for at least `min_lamports`, after the sell tax."
      ],
      "discriminator": [
        51,
        230,
        133,
        164,
        1,
        127,
        131,
        173
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "seller",
          "writable": true,
          "signer": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "buybackVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  121,
                  98,
                  97,
                  99,
                  107
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "option",
          "type": "u8"
        },
        {
          "name": "shares",
          "type": "u64"
        },
        {
          "name": "minLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "setMarketPaused",
      "docs": [
        "Admin: pause or resume trading on a market."
      ],
      "discriminator": [
        233,
        31,
        161,
        248,
        178,
        111,
        102,
        65
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "paused",
          "type": "bool"
        }
      ]
    },
    {
      "name": "settleDispute",
      "docs": [
        "Admin: settle a disputed market. The bond goes back to the disputer if the outcome changed, otherwise to the",
        "treasury."
      ],
      "discriminator": [
        155,
        147,
        5,
        44,
        20,
        204,
        146,
        43
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "signer",
          "docs": [
            "The admin for `settle_dispute`; anyone for `void_unresolved`."
          ],
          "signer": true
        },
        {
          "name": "disputer",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": "u8"
        }
      ]
    },
    {
      "name": "updateConfig",
      "docs": [
        "Admin: change settings. Fields left as None stay as they are. New values apply to markets opened afterwards;",
        "a market keeps the curve and fees it was opened with. `max_pot` applies to every open market."
      ],
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        }
      ],
      "args": [
        {
          "name": "u",
          "type": {
            "defined": {
              "name": "configUpdate"
            }
          }
        }
      ]
    },
    {
      "name": "voidUnresolved",
      "docs": [
        "Anyone: void a market nobody settled in time (no proposal by its end plus the timeout, or a dispute the admin",
        "left unsettled that long). Everyone is refunded; a dispute bond goes back to the disputer."
      ],
      "discriminator": [
        95,
        201,
        174,
        93,
        172,
        84,
        95,
        71
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "signer",
          "docs": [
            "The admin for `settle_dispute`; anyone for `void_unresolved`."
          ],
          "signer": true
        },
        {
          "name": "disputer",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    }
  ],
  "events": [
    {
      "name": "buybackSent",
      "discriminator": [
        89,
        219,
        18,
        157,
        118,
        64,
        170,
        87
      ]
    },
    {
      "name": "claimed",
      "discriminator": [
        217,
        192,
        123,
        72,
        108,
        150,
        248,
        33
      ]
    },
    {
      "name": "creatorFeesClaimed",
      "discriminator": [
        189,
        178,
        21,
        181,
        171,
        179,
        131,
        1
      ]
    },
    {
      "name": "marketCreated",
      "discriminator": [
        88,
        184,
        130,
        231,
        226,
        84,
        6,
        58
      ]
    },
    {
      "name": "marketPaused",
      "discriminator": [
        174,
        108,
        119,
        17,
        118,
        97,
        185,
        4
      ]
    },
    {
      "name": "marketSettled",
      "discriminator": [
        237,
        212,
        22,
        175,
        201,
        117,
        215,
        99
      ]
    },
    {
      "name": "outcomeDisputed",
      "discriminator": [
        245,
        28,
        241,
        123,
        136,
        138,
        136,
        108
      ]
    },
    {
      "name": "outcomeProposed",
      "discriminator": [
        100,
        79,
        89,
        60,
        234,
        81,
        68,
        43
      ]
    },
    {
      "name": "priceSnapshot",
      "discriminator": [
        140,
        142,
        201,
        27,
        83,
        92,
        147,
        45
      ]
    },
    {
      "name": "sharesBought",
      "discriminator": [
        240,
        98,
        69,
        10,
        253,
        234,
        226,
        65
      ]
    },
    {
      "name": "sharesSold",
      "discriminator": [
        35,
        231,
        5,
        53,
        228,
        158,
        113,
        251
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notAdmin",
      "msg": "Only the admin can do this"
    },
    {
      "code": 6001,
      "name": "notUpgradeAuthority",
      "msg": "Only the program's upgrade authority can set it up"
    },
    {
      "code": 6002,
      "name": "notCreator",
      "msg": "Only the market's creator or the admin can do this"
    },
    {
      "code": 6003,
      "name": "notResolver",
      "msg": "You can't resolve this market"
    },
    {
      "code": 6004,
      "name": "creationPaused",
      "msg": "Market creation is paused"
    },
    {
      "code": 6005,
      "name": "optionCount",
      "msg": "A market needs 2 to 10 options"
    },
    {
      "code": 6006,
      "name": "nameLength",
      "msg": "Name is empty or too long"
    },
    {
      "code": 6007,
      "name": "invalidMarketType",
      "msg": "Unknown market type"
    },
    {
      "code": 6008,
      "name": "expiryInPast",
      "msg": "The deadline is in the past"
    },
    {
      "code": 6009,
      "name": "dailyLimit",
      "msg": "Today's market limit is reached"
    },
    {
      "code": 6010,
      "name": "invalidOption",
      "msg": "No such option"
    },
    {
      "code": 6011,
      "name": "zeroAmount",
      "msg": "Amount is zero"
    },
    {
      "code": 6012,
      "name": "tradingPaused",
      "msg": "Trading is paused on this market"
    },
    {
      "code": 6013,
      "name": "marketEnded",
      "msg": "This market has ended"
    },
    {
      "code": 6014,
      "name": "notOpen",
      "msg": "This market isn't open for trading"
    },
    {
      "code": 6015,
      "name": "notProposed",
      "msg": "This market has no outcome proposed"
    },
    {
      "code": 6016,
      "name": "notDisputed",
      "msg": "This market isn't disputed"
    },
    {
      "code": 6017,
      "name": "disputeWindowOver",
      "msg": "The dispute window has closed"
    },
    {
      "code": 6018,
      "name": "disputeWindowOpen",
      "msg": "The dispute window is still open"
    },
    {
      "code": 6019,
      "name": "notTimedOut",
      "msg": "This market can't be voided yet"
    },
    {
      "code": 6020,
      "name": "notSettled",
      "msg": "This market isn't settled yet"
    },
    {
      "code": 6021,
      "name": "wrongDisputer",
      "msg": "That isn't the disputer"
    },
    {
      "code": 6022,
      "name": "notEnoughShares",
      "msg": "You don't hold that many shares"
    },
    {
      "code": 6023,
      "name": "positionNotEmpty",
      "msg": "The position still holds shares"
    },
    {
      "code": 6024,
      "name": "slippage",
      "msg": "The price moved past your limit"
    },
    {
      "code": 6025,
      "name": "marketFull",
      "msg": "This market is full until the program is audited"
    },
    {
      "code": 6026,
      "name": "reserveTooLow",
      "msg": "Not enough SOL for this"
    },
    {
      "code": 6027,
      "name": "promiseUncovered",
      "msg": "This would leave a promise uncovered"
    },
    {
      "code": 6028,
      "name": "feeCanOnlyGoDown",
      "msg": "Fees can only be lowered"
    },
    {
      "code": 6029,
      "name": "feeTooHigh",
      "msg": "Fee is above the maximum"
    },
    {
      "code": 6030,
      "name": "sellTaxTooLow",
      "msg": "The sell tax must be higher than the buy fees"
    },
    {
      "code": 6031,
      "name": "badSplit",
      "msg": "Splits must add up to 100%"
    },
    {
      "code": 6032,
      "name": "badCurve",
      "msg": "Unknown curve, or a curve with no price"
    },
    {
      "code": 6033,
      "name": "badPromise",
      "msg": "Promise strength is above 100%"
    },
    {
      "code": 6034,
      "name": "badTiming",
      "msg": "Dispute window or timeout out of range"
    },
    {
      "code": 6035,
      "name": "zeroAddress",
      "msg": "Address can't be empty"
    },
    {
      "code": 6036,
      "name": "wrongTreasury",
      "msg": "That isn't the treasury"
    },
    {
      "code": 6037,
      "name": "wrongRelay",
      "msg": "That isn't Relay's account from the config"
    },
    {
      "code": 6038,
      "name": "buybackAmountMismatch",
      "msg": "The buyback moved the wrong amount"
    },
    {
      "code": 6039,
      "name": "mathOverflow",
      "msg": "Number too large"
    }
  ],
  "types": [
    {
      "name": "buybackSent",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "lamports",
            "type": "u64"
          },
          {
            "name": "requestId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "claimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "lamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "resolver",
            "docs": [
              "The bot that proposes outcomes, opens protocol markets and runs buybacks."
            ],
            "type": "pubkey"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "creationFee",
            "docs": [
              "Lamports to open a market, split like the protocol fee."
            ],
            "type": "u64"
          },
          {
            "name": "protocolFeeBps",
            "docs": [
              "Protocol fee on every buy, in basis points (50 = 0.5%)."
            ],
            "type": "u16"
          },
          {
            "name": "maxCreatorFeeBps",
            "docs": [
              "The most a creator can set as their fee on buys."
            ],
            "type": "u16"
          },
          {
            "name": "protocolTreasuryBps",
            "docs": [
              "The treasury's part of every protocol cut; the rest goes to the $PFWA buyback vault."
            ],
            "type": "u16"
          },
          {
            "name": "sellTaxBps",
            "docs": [
              "Minimum sell tax before the deadline. Always above the protocol fee plus the most a creator can charge."
            ],
            "type": "u16"
          },
          {
            "name": "sellPotBps",
            "docs": [
              "How the minimum sell tax splits. The three add up to 10,000."
            ],
            "type": "u16"
          },
          {
            "name": "sellProtocolBps",
            "type": "u16"
          },
          {
            "name": "sellCreatorBps",
            "type": "u16"
          },
          {
            "name": "basePrice",
            "docs": [
              "New markets' curve: the first share's price (lamports per whole share) and the supply (raw units) at which",
              "the price has doubled."
            ],
            "type": "u64"
          },
          {
            "name": "doublingShares",
            "type": "u64"
          },
          {
            "name": "maxPot",
            "docs": [
              "The most a market's pot may hold, in lamports. 0 = no limit."
            ],
            "type": "u64"
          },
          {
            "name": "disputeWindow",
            "docs": [
              "Seconds after a proposal during which anyone can dispute it."
            ],
            "type": "i64"
          },
          {
            "name": "disputeBond",
            "docs": [
              "Lamports a disputer posts."
            ],
            "type": "u64"
          },
          {
            "name": "resolveTimeout",
            "docs": [
              "Seconds after a market's end (or a dispute) before anyone can void it, if it is still unsettled."
            ],
            "type": "i64"
          },
          {
            "name": "maxDailyMarkets",
            "type": "u32"
          },
          {
            "name": "creationPaused",
            "type": "bool"
          },
          {
            "name": "marketCount",
            "type": "u64"
          },
          {
            "name": "currentDay",
            "type": "i64"
          },
          {
            "name": "dayCount",
            "type": "u32"
          },
          {
            "name": "relayProgram",
            "docs": [
              "Relay's Solana deposit: its program, config and vault accounts, and the deposit instruction's discriminator."
            ],
            "type": "pubkey"
          },
          {
            "name": "relayConfig",
            "type": "pubkey"
          },
          {
            "name": "relayVault",
            "type": "pubkey"
          },
          {
            "name": "relayDepositDiscriminator",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "configParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "resolver",
            "type": "pubkey"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "creationFee",
            "type": "u64"
          },
          {
            "name": "protocolFeeBps",
            "type": "u16"
          },
          {
            "name": "maxCreatorFeeBps",
            "type": "u16"
          },
          {
            "name": "protocolTreasuryBps",
            "type": "u16"
          },
          {
            "name": "sellTaxBps",
            "type": "u16"
          },
          {
            "name": "sellPotBps",
            "type": "u16"
          },
          {
            "name": "sellProtocolBps",
            "type": "u16"
          },
          {
            "name": "sellCreatorBps",
            "type": "u16"
          },
          {
            "name": "basePrice",
            "type": "u64"
          },
          {
            "name": "doublingShares",
            "type": "u64"
          },
          {
            "name": "maxPot",
            "type": "u64"
          },
          {
            "name": "disputeWindow",
            "type": "i64"
          },
          {
            "name": "disputeBond",
            "type": "u64"
          },
          {
            "name": "resolveTimeout",
            "type": "i64"
          },
          {
            "name": "maxDailyMarkets",
            "type": "u32"
          },
          {
            "name": "relayProgram",
            "type": "pubkey"
          },
          {
            "name": "relayConfig",
            "type": "pubkey"
          },
          {
            "name": "relayVault",
            "type": "pubkey"
          },
          {
            "name": "relayDepositDiscriminator",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          }
        ]
      }
    },
    {
      "name": "configUpdate",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "newAdmin",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "resolver",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "treasury",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "creationFee",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "protocolFeeBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "maxCreatorFeeBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "protocolTreasuryBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "sellTaxBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "sellPotBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "sellProtocolBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "sellCreatorBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "basePrice",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "doublingShares",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "maxPot",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "disputeWindow",
            "type": {
              "option": "i64"
            }
          },
          {
            "name": "disputeBond",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "resolveTimeout",
            "type": {
              "option": "i64"
            }
          },
          {
            "name": "maxDailyMarkets",
            "type": {
              "option": "u32"
            }
          },
          {
            "name": "creationPaused",
            "type": {
              "option": "bool"
            }
          },
          {
            "name": "relayProgram",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "relayConfig",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "relayVault",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "relayDepositDiscriminator",
            "type": {
              "option": {
                "array": [
                  "u8",
                  8
                ]
              }
            }
          }
        ]
      }
    },
    {
      "name": "creatorFeesClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "lamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "market",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "feeRecipient",
            "docs": [
              "Receives the creator fees: the creator, or the treasury on protocol markets."
            ],
            "type": "pubkey"
          },
          {
            "name": "marketType",
            "docs": [
              "0 binary, 1 multi-option, 2 custom (labels only)."
            ],
            "type": "u8"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "optionNames",
            "type": {
              "vec": "string"
            }
          },
          {
            "name": "optionCount",
            "type": "u8"
          },
          {
            "name": "expirationTime",
            "type": "i64"
          },
          {
            "name": "curve",
            "type": "u8"
          },
          {
            "name": "basePrice",
            "type": "u64"
          },
          {
            "name": "doublingShares",
            "type": "u64"
          },
          {
            "name": "protocolFeeBps",
            "type": "u16"
          },
          {
            "name": "creatorFeeBps",
            "docs": [
              "The only setting that can change later, and only down."
            ],
            "type": "u16"
          },
          {
            "name": "protocolTreasuryBps",
            "type": "u16"
          },
          {
            "name": "sellTaxBps",
            "type": "u16"
          },
          {
            "name": "sellPotBps",
            "type": "u16"
          },
          {
            "name": "sellCreatorBps",
            "type": "u16"
          },
          {
            "name": "promiseBps",
            "docs": [
              "How much of their share of the pot above their cost a buyer is promised (10,000 = all of it)."
            ],
            "type": "u16"
          },
          {
            "name": "supplies",
            "type": {
              "array": [
                "u64",
                10
              ]
            }
          },
          {
            "name": "reserves",
            "docs": [
              "Lamports each option's curve holds; always `reserve_at(supply)`."
            ],
            "type": {
              "array": [
                "u64",
                10
              ]
            }
          },
          {
            "name": "promised",
            "docs": [
              "What each option's holders are promised in total if it wins."
            ],
            "type": {
              "array": [
                "u64",
                10
              ]
            }
          },
          {
            "name": "bonusPot",
            "docs": [
              "Sell taxes kept for the winners."
            ],
            "type": "u64"
          },
          {
            "name": "totalCost",
            "docs": [
              "What every open position paid in (curve cost), for refunds if the market is voided."
            ],
            "type": "u64"
          },
          {
            "name": "creatorFeesOwed",
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "proposedOutcome",
            "type": "u8"
          },
          {
            "name": "proposedAt",
            "type": "i64"
          },
          {
            "name": "proposer",
            "type": "pubkey"
          },
          {
            "name": "disputer",
            "type": "pubkey"
          },
          {
            "name": "disputeBond",
            "type": "u64"
          },
          {
            "name": "winningOption",
            "type": "u8"
          },
          {
            "name": "finalPot",
            "type": "u64"
          },
          {
            "name": "finalPromised",
            "type": "u64"
          },
          {
            "name": "finalSupply",
            "type": "u64"
          },
          {
            "name": "finalCost",
            "type": "u64"
          },
          {
            "name": "payoutLeft",
            "docs": [
              "Lamports still owed to positions after settlement."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "marketCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "optionNames",
            "type": {
              "vec": "string"
            }
          },
          {
            "name": "expirationTime",
            "type": "i64"
          },
          {
            "name": "marketType",
            "type": "u8"
          },
          {
            "name": "curve",
            "type": "u8"
          },
          {
            "name": "creatorFeeBps",
            "type": "u16"
          },
          {
            "name": "promiseBps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "marketParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "optionNames",
            "type": {
              "vec": "string"
            }
          },
          {
            "name": "expirationTime",
            "type": "i64"
          },
          {
            "name": "marketType",
            "type": "u8"
          },
          {
            "name": "curve",
            "docs": [
              "0 Steep (linear), 1 Balanced (square root), 2 Gentle (log)."
            ],
            "type": "u8"
          },
          {
            "name": "creatorFeeBps",
            "type": "u16"
          },
          {
            "name": "promiseBps",
            "docs": [
              "10,000 Strong, 5,000 Balanced, 0 None (a buyer is promised only their cost back)."
            ],
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "marketPaused",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "marketSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "outcome",
            "docs": [
              "The winning option, or 255 if the market was voided as invalid."
            ],
            "type": "u8"
          },
          {
            "name": "voided",
            "type": "bool"
          },
          {
            "name": "pot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "outcomeDisputed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "disputer",
            "type": "pubkey"
          },
          {
            "name": "bond",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "outcomeProposed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "outcome",
            "type": "u8"
          },
          {
            "name": "proposer",
            "type": "pubkey"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "position",
      "docs": [
        "One wallet's holding in one option of one market."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "shares",
            "docs": [
              "Raw units (1 share = 1,000,000)."
            ],
            "type": "u64"
          },
          {
            "name": "promise",
            "docs": [
              "Lamports this position is promised at least, if its option wins."
            ],
            "type": "u64"
          },
          {
            "name": "cost",
            "docs": [
              "Curve cost paid in for the shares still held."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "priceSnapshot",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "timestamp",
            "type": "i64"
          },
          {
            "name": "spotPrice",
            "docs": [
              "Lamports per whole share."
            ],
            "type": "u64"
          },
          {
            "name": "supply",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "sharesBought",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "buyer",
            "type": "pubkey"
          },
          {
            "name": "shares",
            "type": "u64"
          },
          {
            "name": "cost",
            "docs": [
              "Curve cost before fees."
            ],
            "type": "u64"
          },
          {
            "name": "protocolFee",
            "type": "u64"
          },
          {
            "name": "creatorFee",
            "type": "u64"
          },
          {
            "name": "promise",
            "docs": [
              "The payout this buy locked in if the option wins."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "sharesSold",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "seller",
            "type": "pubkey"
          },
          {
            "name": "shares",
            "type": "u64"
          },
          {
            "name": "value",
            "docs": [
              "Curve value before the sell tax."
            ],
            "type": "u64"
          },
          {
            "name": "toSeller",
            "type": "u64"
          },
          {
            "name": "toPot",
            "type": "u64"
          },
          {
            "name": "toProtocol",
            "type": "u64"
          },
          {
            "name": "toCreator",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
