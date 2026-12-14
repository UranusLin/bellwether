# Costs

Measured by `pnpm costs` on Stellar testnet (`Test SDF Network ; September 2015`) on 2026-12-14 (UTC), at commit `c3a798f897147bae44c71da05f2b23b613b6f76a`.
This file and `costs.json` are generated; `pnpm demo` prints the same tables without writing them.

```text
Signing mode                Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use
--------------------------  ------------  ---------------------  -----------  ------------  --------------  ---------------
ed25519                               64                 11,147         1440     2,527,353         532,747          522,933
ML-DSA-44                           3732                 19,492         5112     3,664,946          19,492            1,334
ML-DSA-65                           5261                 23,160         6644     4,759,730         552,450          530,623
ML-DSA-87                           7219                 27,951         8600     6,523,095         557,241          530,623
hybrid ed25519 + ML-DSA-65          5325                 24,317         6992     6,087,902         557,451          534,467
```

Steady-state fee by part, in stroops:

```text
Signing mode                Tx size    CPU  Ledger entries  Ledger bytes  Events   Rent  Inclusion   Total
--------------------------  -------  -----  --------------  ------------  ------  -----  ---------  ------
ed25519                       3,734    759           4,531           220     469  1,334        100  11,147
ML-DSA-44                    11,738  1,100           4,531           220     469  1,334        100  19,492
ML-DSA-65                    15,078  1,428           4,531           220     469  1,334        100  23,160
ML-DSA-87                    19,340  1,957           4,531           220     469  1,334        100  27,951
hybrid ed25519 + ML-DSA-65   15,836  1,827           4,531           220     469  1,334        100  24,317
```

Each row is a 1 XLM transfer out of a smart account through the native asset contract, paid by a
separate fee payer. "Steady" is the second identical transfer. Instructions are the budget declared
from the enforcing simulation, not a measurement.

Fee parts, in stroops. The non-refundable resource fee is recomputed from testnet's fee settings
and the declared resources of each transaction (soroban-env-host fees.rs):
- "Tx size": the historical and bandwidth fees, both proportional to the envelope size.
- "CPU": the declared instructions. "Ledger entries" and "Ledger bytes": entries and bytes read
  from disk and written.
- "Events": the refundable fee minus rent (contract events and the return value).
- "Rent": as the network reported it. "Inclusion": the rest of the fee charged.
For all 10 transfers in this run, the recomputed parts add up exactly to the non-refundable fee charged.

Rent in the steady state (1,334 stroops). In every steady transfer the metadata shows one TTL change:
a new temporary nonce entry, which the network writes for each address authorization to stop it being
replayed. It is live until +719 ledgers after the transaction's ledger: 720 ledgers
in all, testnet's minimum TTL for temporary entries (about an hour). No other entry's TTL changes.

Rent on first use. The metadata lists these TTL changes ("+N": ledgers after the transaction's):
- ed25519: created temporary nonce, live until +719; extended persistent SignerData(0), live until +518,400; extended persistent ContextRuleData(0), live until +518,400
- ML-DSA-44: created temporary nonce, live until +719
- ML-DSA-65: created temporary nonce, live until +719; extended persistent SignerData(1), live until +518,400; extended persistent ContextRuleData(1), live until +518,400
- ML-DSA-87: created temporary nonce, live until +719; extended persistent SignerData(1), live until +518,400; extended persistent ContextRuleData(1), live until +518,400
- hybrid ed25519 + ML-DSA-65: created temporary nonce, live until +719; extended persistent SignerData(1), live until +518,400; extended persistent ContextRuleData(1), live until +518,400
Extending entries an account read during authorization to 518,400 ledgers (30 days) is consistent
with the TTL extension in get_persistent_entry (OpenZeppelin stellar-accounts v0.8.0,
packages/accounts/src/smart_account/storage.rs), which extends an entry to 30 days when its TTL is
below 29 days. The metadata gives the rent total, not the rent per entry.

Transactions (first use, then steady state):

- ed25519: [20b1f4674fac…](https://stellar.expert/explorer/testnet/tx/20b1f4674fac25e823f8de5748250bacf7db4b9bbcf767d4857045cb7cf61d7d), [9b1e9908e4e9…](https://stellar.expert/explorer/testnet/tx/9b1e9908e4e99431068bd49ff8aea9cf2f4e2850fd8f3e8fe41b0fbea3d5a484)
- ML-DSA-44: [102a69c83c11…](https://stellar.expert/explorer/testnet/tx/102a69c83c11d3e44559048daaae412afe05d45bf370416b616fb6916d18fbae), [1973b06285c1…](https://stellar.expert/explorer/testnet/tx/1973b06285c1b09757e74c798033aa39b7b3b2a31dd4844a75f1544d5b6c99d3)
- ML-DSA-65: [3a5b6ad26c4d…](https://stellar.expert/explorer/testnet/tx/3a5b6ad26c4d2de11a478f52f68d304633a5df302b0a80387026ca3126b06bde), [1d6d4d1edff8…](https://stellar.expert/explorer/testnet/tx/1d6d4d1edff87b81b5b1064a291654cef8d5296ca6f4bd9377c993256a381728)
- ML-DSA-87: [83de54e84a3f…](https://stellar.expert/explorer/testnet/tx/83de54e84a3feb7b5ed164a6529a914d2043cc4ffc153342d9302e3c3e73c79f), [6f82e9bac03d…](https://stellar.expert/explorer/testnet/tx/6f82e9bac03d6beaa1e68dec57e60691dcaaed8be53b6df94501c477078f1ab2)
- hybrid ed25519 + ML-DSA-65: [c075a3ba1ddc…](https://stellar.expert/explorer/testnet/tx/c075a3ba1ddccaa958c2faacc983d1da265bbd73aa39840c8546cf8aee4e1c42), [f2a80387b7e6…](https://stellar.expert/explorer/testnet/tx/f2a80387b7e616c1270e652bca3b5a74952f4dd343a1b861ad776a441e1f6874)
