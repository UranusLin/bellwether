//! Known-answer tests from the NIST ACVP ML-DSA sigVer vectors.
//!
//! **What these prove:** the native ML-DSA host functions, reached through the
//! contract's own dispatch (`verify_native`), accept and reject the official
//! FIPS 204 vectors for ML-DSA-44, -65 and -87 with the external, pure
//! (not pre-hashed) interface, including non-empty context strings. That is,
//! the primitive in the Soroban test host matches FIPS 204, and the contract
//! maps each tag to the right host function.
//!
//! **What they do not prove:** the contract entry point. ACVP messages are of
//! arbitrary length and use their own contexts, while `verify` only accepts a
//! 32-byte message under [`CONTEXT`](crate::CONTEXT), so the vectors cannot go
//! through `verify` itself. The contract-level behaviour is covered by the
//! integration tests in `tests/`.
//!
//! Vectors: `tests/data/acvp-ml-dsa-sigver-pure.json`, trimmed by
//! `scripts/trim_acvp.py` from the file and commit recorded inside it.

extern crate std;

use super::{verify_native, ParameterSet};
use soroban_sdk::testutils::EnvTestConfig;
use soroban_sdk::xdr::{ContractEventBody, ScErrorCode, ScErrorType, ScVal};
use soroban_sdk::{contract, contractimpl, vec, Bytes, Env, Error, IntoVal, Symbol};
use std::string::String;
use std::vec::Vec;

const VECTORS: &str = include_str!("../tests/data/acvp-ml-dsa-sigver-pure.json");

/// Test-only contract that exposes `verify_native` with a caller-chosen
/// message and context, so a failing vector's trap can be observed.
#[contract]
struct KatHarness;

#[contractimpl]
impl KatHarness {
    pub fn verify_raw(
        e: &Env,
        tag: u32,
        public_key: Bytes,
        message: Bytes,
        signature: Bytes,
        context: Bytes,
    ) {
        let set = ParameterSet::from_tag(tag as u8).expect("known parameter set");
        verify_native(e, set, &public_key, &message, &signature, &context);
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct VectorFile {
    commit: String,
    tests: Vec<Vector>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vector {
    parameter_set: String,
    tc_id: u32,
    test_passed: bool,
    reason: String,
    pk: String,
    message: String,
    context: String,
    signature: String,
}

fn tag_of(parameter_set: &str) -> u8 {
    match parameter_set {
        "ML-DSA-44" => 44,
        "ML-DSA-65" => 65,
        "ML-DSA-87" => 87,
        other => panic!("unexpected parameter set {other}"),
    }
}

#[test]
fn acvp_sigver_vectors() {
    let file: VectorFile = serde_json::from_str(VECTORS).expect("vector file parses");
    assert_eq!(
        file.commit.len(),
        40,
        "vector file records the source commit"
    );

    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let id = env.register(KatHarness, ());
    let function = Symbol::new(&env, "verify_raw");
    let crypto_error = Error::from_type_and_code(ScErrorType::Crypto, ScErrorCode::InvalidInput);

    let mut counts = [[0u32; 2]; 3];
    for v in &file.tests {
        let tag = tag_of(&v.parameter_set);
        let set = ParameterSet::from_tag(tag).unwrap();
        let hex_bytes = |s: &str| Bytes::from_slice(&env, &hex::decode(s).expect("hex"));
        let (pk, sig) = (hex_bytes(&v.pk), hex_bytes(&v.signature));
        assert_eq!(
            (pk.len(), sig.len()),
            (set.public_key_len(), set.signature_len())
        );

        let args = vec![
            &env,
            (tag as u32).into_val(&env),
            pk.into_val(&env),
            hex_bytes(&v.message).into_val(&env),
            sig.into_val(&env),
            hex_bytes(&v.context).into_val(&env),
        ];
        let result = match env.try_invoke_contract::<(), Error>(&id, &function, args) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(error)) => Err(root_cause(&env, error)),
            other => panic!("unexpected result {other:?}"),
        };
        let label = std::format!("{} tcId {} ({})", v.parameter_set, v.tc_id, v.reason);
        let expected = if v.test_passed {
            Ok(())
        } else {
            Err(crypto_error)
        };
        assert_eq!(result, expected, "{label}");
        let row = ParameterSet::ALL.iter().position(|s| *s == set).unwrap();
        counts[row][v.test_passed as usize] += 1;
    }

    // Every parameter set has at least two passing and three failing cases.
    for [failing, passing] in counts {
        assert!(passing >= 2 && failing >= 3, "{counts:?}");
    }
}

/// Returns the error that actually caused a failed call. The host's
/// `try_call` narrows non-contract errors to `Error(Context, InvalidAction)`;
/// the granular error is the latest `error` diagnostic event. Same helper as
/// `tests/common/mod.rs`, which documents it in full.
fn root_cause(env: &Env, error: Error) -> Error {
    let escalated = Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction);
    if error != escalated {
        return error;
    }
    let events = env
        .host()
        .get_diagnostic_events()
        .expect("diagnostic events");
    events
        .0
        .iter()
        .rev()
        .find_map(|e| match &e.event.body {
            ContractEventBody::V0(body) => match body.topics.as_slice() {
                [ScVal::Symbol(topic), ScVal::Error(cause), ..]
                    if topic.0.as_slice() == b"error" =>
                {
                    Some(Error::from(cause.clone()))
                }
                _ => None,
            },
        })
        .unwrap_or(error)
}
