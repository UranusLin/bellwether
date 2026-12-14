//! Shared helpers for the contract-level tests.
//!
//! Keys and signatures come from the `fips204` crate, a pure-Rust FIPS 204
//! implementation that is independent of the `ml-dsa` crate the Soroban host
//! uses. A passing test therefore also shows that the two implementations
//! agree on the pure ML-DSA encoding with a context string.

#![allow(dead_code)]

use bellwether_verifier::{
    MlDsaVerifier, MlDsaVerifierClient, ParameterSet, VerifierError, CONTEXT,
};
use fips204::traits::{KeyGen, SerDes, Signer};
use fips204::{ml_dsa_44, ml_dsa_65, ml_dsa_87};
use sha2::{Digest, Sha256};
use soroban_sdk::xdr::{ContractEventBody, ScErrorCode, ScErrorType, ScVal};
use soroban_sdk::{testutils::EnvTestConfig, Address, Bytes, Env, Error, IntoVal, Symbol};

/// A deterministic ML-DSA keypair for one parameter set.
// Test-only: a few kilobytes on the stack per key is fine.
#[allow(clippy::large_enum_variant)]
pub enum TestKey {
    MlDsa44(ml_dsa_44::PublicKey, ml_dsa_44::PrivateKey),
    MlDsa65(ml_dsa_65::PublicKey, ml_dsa_65::PrivateKey),
    MlDsa87(ml_dsa_87::PublicKey, ml_dsa_87::PrivateKey),
}

impl TestKey {
    /// Derives a keypair for `set` from a one-byte seed.
    pub fn new(set: ParameterSet, seed: u8) -> Self {
        let xi = [seed; 32];
        match set {
            ParameterSet::MlDsa44 => {
                let (pk, sk) = ml_dsa_44::KG::keygen_from_seed(&xi);
                Self::MlDsa44(pk, sk)
            }
            ParameterSet::MlDsa65 => {
                let (pk, sk) = ml_dsa_65::KG::keygen_from_seed(&xi);
                Self::MlDsa65(pk, sk)
            }
            ParameterSet::MlDsa87 => {
                let (pk, sk) = ml_dsa_87::KG::keygen_from_seed(&xi);
                Self::MlDsa87(pk, sk)
            }
        }
    }

    pub fn set(&self) -> ParameterSet {
        match self {
            Self::MlDsa44(..) => ParameterSet::MlDsa44,
            Self::MlDsa65(..) => ParameterSet::MlDsa65,
            Self::MlDsa87(..) => ParameterSet::MlDsa87,
        }
    }

    pub fn public_key(&self) -> Vec<u8> {
        match self {
            Self::MlDsa44(pk, _) => pk.clone().into_bytes().to_vec(),
            Self::MlDsa65(pk, _) => pk.clone().into_bytes().to_vec(),
            Self::MlDsa87(pk, _) => pk.clone().into_bytes().to_vec(),
        }
    }

    /// Signs `message` with pure ML-DSA under `ctx` (deterministic).
    pub fn sign_with_context(&self, message: &[u8], ctx: &[u8]) -> Vec<u8> {
        let rnd = [0u8; 32];
        match self {
            Self::MlDsa44(_, sk) => sk.try_sign_with_seed(&rnd, message, ctx).unwrap().to_vec(),
            Self::MlDsa65(_, sk) => sk.try_sign_with_seed(&rnd, message, ctx).unwrap().to_vec(),
            Self::MlDsa87(_, sk) => sk.try_sign_with_seed(&rnd, message, ctx).unwrap().to_vec(),
        }
    }

    /// Key data as stored in the account: `tag ‖ sha256(public_key)`.
    pub fn key_data(&self) -> Vec<u8> {
        let mut out = vec![self.set().tag()];
        out.extend_from_slice(&Sha256::digest(self.public_key()));
        out
    }

    /// Signature data for `message`: `public_key ‖ signature` under [`CONTEXT`].
    pub fn sig_data(&self, message: &[u8]) -> Vec<u8> {
        let mut out = self.public_key();
        out.extend(self.sign_with_context(message, CONTEXT));
        out
    }
}

/// A test environment with the verifier registered.
///
/// Snapshot capture is off: the ML-DSA keys and signatures would make every
/// snapshot file large, and the tests assert on results, not snapshots.
pub struct Harness {
    pub env: Env,
    pub id: Address,
}

impl Harness {
    pub fn new() -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        let id = env.register(MlDsaVerifier, ());
        Self { env, id }
    }

    pub fn client(&self) -> MlDsaVerifierClient<'_> {
        MlDsaVerifierClient::new(&self.env, &self.id)
    }

    pub fn bytes(&self, data: &[u8]) -> Bytes {
        Bytes::from_slice(&self.env, data)
    }

    /// Calls `verify` and returns the error that caused a failure, so tests
    /// can tell a typed contract error from a host crypto error.
    pub fn verify(&self, payload: &[u8], key_data: &[u8], sig_data: &[u8]) -> Result<bool, Error> {
        let args = soroban_sdk::vec![
            &self.env,
            self.bytes(payload).into_val(&self.env),
            self.bytes(key_data).into_val(&self.env),
            self.bytes(sig_data).into_val(&self.env),
        ];
        let verify = Symbol::new(&self.env, "verify");
        match self
            .env
            .try_invoke_contract::<bool, Error>(&self.id, &verify, args)
        {
            Ok(Ok(valid)) => Ok(valid),
            Ok(Err(conversion)) => panic!("unexpected return value: {conversion:?}"),
            Err(Ok(error)) => Err(root_cause(&self.env, error)),
            Err(Err(invoke)) => panic!("unexpected invoke error: {invoke:?}"),
        }
    }
}

/// Returns the error that actually caused a failed call.
///
/// The test calls `verify` through the host's `try_call`, which passes
/// contract errors through but narrows every other recoverable host error,
/// such as a failed ML-DSA verification, to `Error(Context, InvalidAction)`
/// (`soroban-env-host` 30.0.1, `Host::try_call`). The granular error is still
/// recorded as the latest `error` diagnostic event, so this reads it from
/// there. A top-level invocation on the network reports the granular error
/// directly, and the OpenZeppelin account uses a plain (non-`try_`) call, so
/// any failure aborts its `__check_auth` either way.
///
/// `Env::host` is a `#[doc(hidden)]` soroban-sdk API; it is used only here.
pub fn root_cause(env: &Env, error: Error) -> Error {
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

/// The error a contract call fails with when it raises `error`.
pub fn contract_error(error: VerifierError) -> Error {
    Error::from_contract_error(error as u32)
}

/// The error the host raises when ML-DSA verification rejects a signature.
pub fn crypto_error() -> Error {
    Error::from_type_and_code(ScErrorType::Crypto, ScErrorCode::InvalidInput)
}

/// A fixed 32-byte message, standing in for the account's auth digest.
pub const DIGEST: [u8; 32] = [0x5a; 32];
