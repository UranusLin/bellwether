# Costs

Measured by `pnpm costs` on Stellar testnet (`Test SDF Network ; September 2015`) on 2026-12-14 (UTC), at commit `378da1e66975d501b5e146cfef5ed47082091578`.
This file is generated; `pnpm demo` prints the same table without writing it.

```text
Signing mode                Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use
--------------------------  ------------  ---------------------  -----------  ------------  --------------  ---------------
ed25519                               64                 11,146         1440     2,527,353         523,775          513,961
ML-DSA-44                           3732                 19,491         5112     3,664,946          19,491            1,333
ML-DSA-65                           5261                 23,159         6644     4,759,730         543,346          521,519
ML-DSA-87                           7219                 27,950         8600     6,523,095         548,137          521,519
hybrid ed25519 + ML-DSA-65          5325                 24,316         6992     6,088,515         548,281          525,297
```

Each row is a 1 XLM transfer out of a smart account through the native asset contract, paid by a
separate fee payer. "Steady" is the second identical transfer. Instructions are the budget declared
from the enforcing simulation, not a measurement.

"First use" is the first transfer under that rule. Its rent is what the network reported for that
transaction. In this account code it comes from extend_ttl calls: when the account reads a
rule's and its signers' storage entries during authorization, it extends their time to live to
30 days (stellar-accounts v0.8.0, get_persistent_entry). New entries start with a shorter TTL, so
the first authorization under a rule pays for that extension. Later reads extend again only once
the remaining TTL falls below 29 days. ML-DSA-44 shows no first-use rent here because its rule
was already extended when that key signed the transaction that added the ML-DSA-87 rule.

Transactions (steady state):

- ed25519: [8eead651450f69a59940aa42d0a88bc3a5cc6d0a48b1190a9431074ad225b974](https://stellar.expert/explorer/testnet/tx/8eead651450f69a59940aa42d0a88bc3a5cc6d0a48b1190a9431074ad225b974)
- ML-DSA-44: [fdbc72969eea9f1449075538cf2e365a1af6cf252fb2cb6bf466828e01d8d1f1](https://stellar.expert/explorer/testnet/tx/fdbc72969eea9f1449075538cf2e365a1af6cf252fb2cb6bf466828e01d8d1f1)
- ML-DSA-65: [e776a68c79fc8b7605170a91e5bd5e5769f15ad231f1f562be2955bff63d079b](https://stellar.expert/explorer/testnet/tx/e776a68c79fc8b7605170a91e5bd5e5769f15ad231f1f562be2955bff63d079b)
- ML-DSA-87: [bcb4dc44d67618b22633870ce0c2e6c8b5984e2d6848e191e42a61ceff613e18](https://stellar.expert/explorer/testnet/tx/bcb4dc44d67618b22633870ce0c2e6c8b5984e2d6848e191e42a61ceff613e18)
- hybrid ed25519 + ML-DSA-65: [a2cf19a93002041f04c94e18a61e091e0b25922543c0774391615eb378de1afb](https://stellar.expert/explorer/testnet/tx/a2cf19a93002041f04c94e18a61e091e0b25922543c0774391615eb378de1afb)
