//! Contract-level tests: the `verify`, `canonicalize_key` and
//! `batch_canonicalize_key` entry points as a smart account would call them.
//!
//! These tests prove the contract's own logic: the key and signature data
//! formats, the parameter-set binding, the fixed context string, and which
//! error each kind of bad input produces. Whether the host primitive itself
//! matches FIPS 204 is covered by the NIST known-answer tests in `src/kat.rs`.

mod common;

use bellwether_verifier::{ParameterSet, VerifierError, CONTEXT, KEY_DATA_LEN, MESSAGE_LEN};
use common::{contract_error, crypto_error, Harness, TestKey, DIGEST};
use soroban_sdk::{vec as soroban_vec, Bytes};

#[test]
fn valid_signature_verifies_for_every_parameter_set() {
    let h = Harness::new();
    for set in ParameterSet::ALL {
        let key = TestKey::new(set, 1);
        assert_eq!(
            h.verify(&DIGEST, &key.key_data(), &key.sig_data(&DIGEST)),
            Ok(true),
            "{set:?}"
        );
    }
}

#[test]
fn generated_client_returns_true() {
    let h = Harness::new();
    let key = TestKey::new(ParameterSet::MlDsa65, 2);
    let valid = h.client().verify(
        &h.bytes(&DIGEST),
        &h.bytes(&key.key_data()),
        &h.bytes(&key.sig_data(&DIGEST)),
    );
    assert!(valid);
}

#[test]
fn signature_over_another_message_is_rejected_by_the_host() {
    let h = Harness::new();
    for set in ParameterSet::ALL {
        let key = TestKey::new(set, 3);
        let other = [0xa5; 32];
        assert_eq!(
            h.verify(&DIGEST, &key.key_data(), &key.sig_data(&other)),
            Err(crypto_error())
        );
    }
}

#[test]
fn signature_from_another_key_is_rejected() {
    // The other key's public key is presented, but the stored hash belongs to
    // `owner`, so this fails on the hash check before reaching the host.
    let h = Harness::new();
    for set in ParameterSet::ALL {
        let owner = TestKey::new(set, 4);
        let attacker = TestKey::new(set, 5);
        assert_eq!(
            h.verify(&DIGEST, &owner.key_data(), &attacker.sig_data(&DIGEST)),
            Err(contract_error(VerifierError::PublicKeyMismatch))
        );
        // The owner's public key with the attacker's signature reaches the
        // host and fails there.
        let mut sig_data = owner.public_key();
        sig_data.extend(attacker.sign_with_context(&DIGEST, CONTEXT));
        assert_eq!(
            h.verify(&DIGEST, &owner.key_data(), &sig_data),
            Err(crypto_error())
        );
    }
}

#[test]
fn signature_under_another_context_is_rejected_by_the_host() {
    let h = Harness::new();
    for set in ParameterSet::ALL {
        let key = TestKey::new(set, 6);
        for ctx in [
            &b""[..],
            b"bellwether:oz-smart-account:v2",
            b"some-other-protocol",
        ] {
            let mut sig_data = key.public_key();
            sig_data.extend(key.sign_with_context(&DIGEST, ctx));
            assert_eq!(
                h.verify(&DIGEST, &key.key_data(), &sig_data),
                Err(crypto_error())
            );
        }
    }
}

#[test]
fn wrong_public_key_hash_is_rejected() {
    let h = Harness::new();
    let key = TestKey::new(ParameterSet::MlDsa44, 7);
    let mut key_data = key.key_data();
    key_data[32] ^= 1;
    assert_eq!(
        h.verify(&DIGEST, &key_data, &key.sig_data(&DIGEST)),
        Err(contract_error(VerifierError::PublicKeyMismatch))
    );
}

#[test]
fn tag_must_match_the_signature_data_for_every_cross_set_pair() {
    let h = Harness::new();
    for signed_with in ParameterSet::ALL {
        let key = TestKey::new(signed_with, 8);
        let sig_data = key.sig_data(&DIGEST);
        for claimed in ParameterSet::ALL.into_iter().filter(|s| *s != signed_with) {
            // Same public-key hash, but the tag names another parameter set.
            let mut key_data = key.key_data();
            key_data[0] = claimed.tag();
            assert_eq!(
                h.verify(&DIGEST, &key_data, &sig_data),
                Err(contract_error(VerifierError::SigDataLength)),
                "signed with {signed_with:?}, tag says {claimed:?}"
            );
        }
    }
}

#[test]
fn unknown_tag_is_rejected() {
    let h = Harness::new();
    let key = TestKey::new(ParameterSet::MlDsa65, 9);
    let sig_data = key.sig_data(&DIGEST);
    for tag in [0u8, 1, 2, 3, 5, 43, 45, 64, 66, 86, 88, 255] {
        let mut key_data = key.key_data();
        key_data[0] = tag;
        assert_eq!(
            h.verify(&DIGEST, &key_data, &sig_data),
            Err(contract_error(VerifierError::UnknownParameterSet)),
            "tag {tag}"
        );
    }
}

#[test]
fn key_data_must_be_exactly_33_bytes() {
    let h = Harness::new();
    let key = TestKey::new(ParameterSet::MlDsa65, 10);
    let sig_data = key.sig_data(&DIGEST);
    let full = key.key_data();
    let mut oversized = full.clone();
    oversized.push(0);
    for key_data in [vec![], full[..1].to_vec(), full[..32].to_vec(), oversized] {
        assert_eq!(
            h.verify(&DIGEST, &key_data, &sig_data),
            Err(contract_error(VerifierError::KeyDataLength)),
            "{} bytes",
            key_data.len()
        );
    }
}

#[test]
fn signature_data_must_have_the_exact_length_of_the_set() {
    let h = Harness::new();
    for set in ParameterSet::ALL {
        let key = TestKey::new(set, 11);
        let full = key.sig_data(&DIGEST);
        let mut oversized = full.clone();
        oversized.push(0);
        let candidates = [
            vec![],
            key.public_key(),
            full[..full.len() - 1].to_vec(),
            oversized,
        ];
        for sig_data in candidates {
            assert_eq!(
                h.verify(&DIGEST, &key.key_data(), &sig_data),
                Err(contract_error(VerifierError::SigDataLength)),
                "{set:?}, {} bytes",
                sig_data.len()
            );
        }
    }
}

#[test]
fn message_must_be_exactly_32_bytes() {
    let h = Harness::new();
    let key = TestKey::new(ParameterSet::MlDsa44, 12);
    for len in [0usize, 1, 31, 33, 64] {
        // Even a signature that is valid for this exact message is refused.
        let message = vec![0x11; len];
        assert_eq!(
            h.verify(&message, &key.key_data(), &key.sig_data(&message)),
            Err(contract_error(VerifierError::MessageLength)),
            "{len} bytes"
        );
    }
}

#[test]
fn canonicalize_returns_valid_key_data_unchanged() {
    let h = Harness::new();
    for set in ParameterSet::ALL {
        let key_data = h.bytes(&TestKey::new(set, 13).key_data());
        assert_eq!(h.client().canonicalize_key(&key_data), key_data);
    }
}

#[test]
fn canonicalize_rejects_malformed_key_data() {
    let h = Harness::new();
    let client = h.client();
    let short = h.bytes(&[65u8; 32]);
    assert_eq!(
        client.try_canonicalize_key(&short),
        Err(Ok(contract_error(VerifierError::KeyDataLength)))
    );
    let unknown = h.bytes(&[66u8; 33]);
    assert_eq!(
        client.try_canonicalize_key(&unknown),
        Err(Ok(contract_error(VerifierError::UnknownParameterSet)))
    );
}

#[test]
fn batch_canonicalize_preserves_order() {
    let h = Harness::new();
    let keys: Vec<Bytes> = ParameterSet::ALL
        .iter()
        .map(|set| h.bytes(&TestKey::new(*set, 14).key_data()))
        .collect();
    let input = soroban_vec![&h.env, keys[2].clone(), keys[0].clone(), keys[1].clone()];
    assert_eq!(h.client().batch_canonicalize_key(&input), input);
    assert_eq!(
        h.client().batch_canonicalize_key(&soroban_vec![&h.env]),
        soroban_vec![&h.env]
    );
}

#[test]
fn batch_canonicalize_rejects_any_malformed_entry() {
    let h = Harness::new();
    let good = h.bytes(&TestKey::new(ParameterSet::MlDsa87, 15).key_data());
    let bad = h.bytes(&[87u8; 34]);
    let input = soroban_vec![&h.env, good, bad];
    assert_eq!(
        h.client().try_batch_canonicalize_key(&input),
        Err(Ok(contract_error(VerifierError::KeyDataLength)))
    );
}

#[test]
fn constants_match_fips_204() {
    let sizes: Vec<_> = ParameterSet::ALL
        .iter()
        .map(|s| (s.tag(), s.public_key_len(), s.signature_len()))
        .collect();
    assert_eq!(
        sizes,
        [(44, 1312, 2420), (65, 1952, 3309), (87, 2592, 4627)]
    );
    for set in ParameterSet::ALL {
        assert_eq!(ParameterSet::from_tag(set.tag()), Some(set));
    }
    assert_eq!((KEY_DATA_LEN, MESSAGE_LEN), (33, 32));
    assert_eq!(CONTEXT, b"bellwether:oz-smart-account:v1");
}
