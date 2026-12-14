//! Property test: flipping any single byte of the signature data or of the
//! message makes verification fail, and fail for the expected reason.
//!
//! * A changed byte in the public-key part of the signature data no longer
//!   hashes to the stored key: `VerifierError::PublicKeyMismatch`.
//! * A changed byte in the signature part, or in the message, is rejected by
//!   the host's ML-DSA verification: a host crypto error.

mod common;

use bellwether_verifier::{ParameterSet, VerifierError};
use common::{contract_error, crypto_error, Harness, TestKey, DIGEST};
use proptest::prelude::*;

struct Fixture {
    key_data: Vec<u8>,
    sig_data: Vec<u8>,
    public_key_len: usize,
}

fn fixture(set: ParameterSet) -> Fixture {
    let key = TestKey::new(set, 42);
    Fixture {
        key_data: key.key_data(),
        sig_data: key.sig_data(&DIGEST),
        public_key_len: set.public_key_len() as usize,
    }
}

fn set_strategy() -> impl Strategy<Value = ParameterSet> {
    prop::sample::select(ParameterSet::ALL.to_vec())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(96))]

    #[test]
    fn corrupting_signature_data_fails(
        set in set_strategy(),
        position in any::<prop::sample::Index>(),
        flip in 1u8..=255,
    ) {
        let h = Harness::new();
        let f = fixture(set);
        let i = position.index(f.sig_data.len());
        let mut sig_data = f.sig_data.clone();
        sig_data[i] ^= flip;

        let expected = if i < f.public_key_len {
            contract_error(VerifierError::PublicKeyMismatch)
        } else {
            crypto_error()
        };
        prop_assert_eq!(h.verify(&DIGEST, &f.key_data, &sig_data), Err(expected));
    }

    #[test]
    fn corrupting_the_message_fails(
        set in set_strategy(),
        position in 0usize..32,
        flip in 1u8..=255,
    ) {
        let h = Harness::new();
        let f = fixture(set);
        let mut message = DIGEST;
        message[position] ^= flip;
        prop_assert_eq!(h.verify(&message, &f.key_data, &f.sig_data), Err(crypto_error()));
    }
}
