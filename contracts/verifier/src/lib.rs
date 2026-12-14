//! # Bellwether ML-DSA verifier
//!
//! A stateless Soroban contract that lets an OpenZeppelin Stellar smart
//! account accept ML-DSA (NIST FIPS 204) signatures through a
//! `Signer::External(verifier, key_data)` signer. Verification uses the native
//! ML-DSA host functions added in Stellar Protocol 30 (CAP-87).
//!
//! The contract has no constructor, no storage, no admin and no upgrade path.
//! One deployment can serve any number of accounts.
//!
//! ## Interface compatibility
//!
//! The exported functions mirror the `Verifier` trait of OpenZeppelin
//! `stellar-accounts` v0.8.0, as the smart account calls it through its
//! `VerifierClient`:
//! <https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/verifiers/mod.rs>
//!
//! That crate is built on soroban-sdk 28, and ML-DSA needs soroban-sdk 30, so
//! this crate cannot implement the upstream trait directly. It reproduces the
//! contract-level interface instead: `verify(Bytes, Bytes, Bytes) -> bool`,
//! `canonicalize_key(Bytes) -> Bytes` and
//! `batch_canonicalize_key(Vec<Bytes>) -> Vec<Bytes>`.
//!
//! ## Data formats
//!
//! * **Key data** (stored in the account, 33 bytes):
//!   `tag ‖ sha256(public_key)`. The tag is the parameter-set number: 44, 65
//!   or 87. A full ML-DSA public key (1312 to 2592 bytes) is larger than the
//!   account's 256-byte `MAX_EXTERNAL_KEY_SIZE`, so only its hash is stored.
//!   Because the tag is part of the stored key, a signature cannot select a
//!   different parameter set than the one the owner registered.
//! * **Signature data** (supplied per authorization):
//!   `public_key ‖ signature`, with exactly the lengths of the tagged set.
//! * **Message**: the 32-byte digest that the account passes as `hash`. It is
//!   signed with pure (not pre-hashed) ML-DSA under the context string
//!   [`CONTEXT`].
//!
//! ## Failure behaviour
//!
//! As with OpenZeppelin's own v0.8.0 verifiers, `verify` never returns
//! `false`. It returns `true` or traps:
//!
//! * Malformed input traps with a typed [`VerifierError`], following the
//!   upstream library convention (`WebAuthnError` uses `panic_with_error!`).
//! * A well-formed but invalid signature (wrong key, wrong message, wrong
//!   context, or a corrupted signature) makes the ML-DSA host function trap
//!   with `Error(Crypto, InvalidInput)`. The upstream ed25519 verifier
//!   behaves the same way. (A caller using `try_call` sees this narrowed to
//!   `Error(Context, InvalidAction)`, as for any host error.)
//!
//! Either trap aborts the account's `__check_auth`, so authorization fails.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Bytes, BytesN, Env, Vec,
};

/// ML-DSA context string used for every signature this verifier accepts.
///
/// FIPS 204 binds the context into the signed data. A fixed, versioned
/// context separates these signatures from any other use of the same ML-DSA
/// key: a signature made for another protocol, or with an empty context, does
/// not verify here, and a signature made here does not verify elsewhere.
pub const CONTEXT: &[u8] = b"bellwether:oz-smart-account:v1";

/// Length of the key data: one tag byte followed by a SHA-256 hash.
pub const KEY_DATA_LEN: u32 = 33;

/// Length of the message the account asks us to verify (a SHA-256 digest).
pub const MESSAGE_LEN: u32 = 32;

/// An ML-DSA parameter set from FIPS 204.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ParameterSet {
    /// ML-DSA-44, security category 2.
    MlDsa44,
    /// ML-DSA-65, security category 3.
    MlDsa65,
    /// ML-DSA-87, security category 5.
    MlDsa87,
}

impl ParameterSet {
    /// All parameter sets, weakest first.
    pub const ALL: [ParameterSet; 3] = [Self::MlDsa44, Self::MlDsa65, Self::MlDsa87];

    /// Returns the parameter set for a key-data tag byte, if it is known.
    pub const fn from_tag(tag: u8) -> Option<Self> {
        match tag {
            44 => Some(Self::MlDsa44),
            65 => Some(Self::MlDsa65),
            87 => Some(Self::MlDsa87),
            _ => None,
        }
    }

    /// Returns the tag byte that identifies this set in key data.
    pub const fn tag(self) -> u8 {
        match self {
            Self::MlDsa44 => 44,
            Self::MlDsa65 => 65,
            Self::MlDsa87 => 87,
        }
    }

    /// Returns the length in bytes of an encoded public key.
    pub const fn public_key_len(self) -> u32 {
        match self {
            Self::MlDsa44 => 1312,
            Self::MlDsa65 => 1952,
            Self::MlDsa87 => 2592,
        }
    }

    /// Returns the length in bytes of an encoded signature.
    pub const fn signature_len(self) -> u32 {
        match self {
            Self::MlDsa44 => 2420,
            Self::MlDsa65 => 3309,
            Self::MlDsa87 => 4627,
        }
    }

    /// Returns the required signature-data length: public key plus signature.
    pub const fn sig_data_len(self) -> u32 {
        self.public_key_len() + self.signature_len()
    }
}

/// Errors raised for malformed input. An invalid signature is reported by the
/// host as a crypto error instead (see the crate documentation).
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierError {
    /// Key data is not exactly [`KEY_DATA_LEN`] bytes.
    KeyDataLength = 1,
    /// The key-data tag is not 44, 65 or 87.
    UnknownParameterSet = 2,
    /// Signature data does not have the length of the tagged parameter set.
    SigDataLength = 3,
    /// The public key in the signature data does not hash to the stored hash.
    PublicKeyMismatch = 4,
    /// The message is not exactly [`MESSAGE_LEN`] bytes.
    MessageLength = 5,
}

/// The verifier contract. See the crate documentation.
#[contract]
pub struct MlDsaVerifier;

#[contractimpl]
impl MlDsaVerifier {
    /// Verifies an ML-DSA signature over `signature_payload`.
    ///
    /// * `signature_payload` - the 32-byte digest the smart account signs.
    /// * `key_data` - `tag ‖ sha256(public_key)`, 33 bytes.
    /// * `sig_data` - `public_key ‖ signature` for the tagged parameter set.
    ///
    /// Returns `true` when the signature is valid. Never returns `false`:
    /// malformed input traps with a [`VerifierError`], and an invalid
    /// signature traps inside the host's ML-DSA verification.
    pub fn verify(e: &Env, signature_payload: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        let (set, key_hash) = parse_key_data(e, &key_data);
        if sig_data.len() != set.sig_data_len() {
            panic_with_error!(e, VerifierError::SigDataLength);
        }
        let public_key = sig_data.slice(..set.public_key_len());
        let signature = sig_data.slice(set.public_key_len()..);
        if e.crypto().sha256(&public_key).to_bytes() != key_hash {
            panic_with_error!(e, VerifierError::PublicKeyMismatch);
        }
        if signature_payload.len() != MESSAGE_LEN {
            panic_with_error!(e, VerifierError::MessageLength);
        }
        let context = Bytes::from_slice(e, CONTEXT);
        verify_native(
            e,
            set,
            &public_key,
            &signature_payload,
            &signature,
            &context,
        );
        true
    }

    /// Validates `key_data` and returns it unchanged as its canonical form.
    ///
    /// Key data is already canonical: the tag fixes the parameter set and
    /// the hash fixes the public key, so two key data values refer to the
    /// same key exactly when their bytes are equal. A tag that does not match
    /// the hashed key's real parameter set yields key data that can never
    /// verify, not a second identity for the same key.
    ///
    /// Traps with [`VerifierError::KeyDataLength`] or
    /// [`VerifierError::UnknownParameterSet`] for malformed key data. The
    /// v0.8.0 account calls `batch_canonicalize_key` when signers are added,
    /// so malformed key data is rejected at registration time.
    pub fn canonicalize_key(e: &Env, key_data: Bytes) -> Bytes {
        parse_key_data(e, &key_data);
        key_data
    }

    /// Applies [`Self::canonicalize_key`] to each entry, preserving order.
    pub fn batch_canonicalize_key(e: &Env, keys_data: Vec<Bytes>) -> Vec<Bytes> {
        Vec::from_iter(
            e,
            keys_data
                .iter()
                .map(|key_data| Self::canonicalize_key(e, key_data)),
        )
    }
}

/// Splits key data into its parameter set and public-key hash, trapping with
/// a [`VerifierError`] if it is malformed.
fn parse_key_data(e: &Env, key_data: &Bytes) -> (ParameterSet, BytesN<32>) {
    if key_data.len() != KEY_DATA_LEN {
        panic_with_error!(e, VerifierError::KeyDataLength);
    }
    let mut raw = [0u8; KEY_DATA_LEN as usize];
    key_data.copy_into_slice(&mut raw);
    let Some(set) = ParameterSet::from_tag(raw[0]) else {
        panic_with_error!(e, VerifierError::UnknownParameterSet);
    };
    let mut hash = [0u8; 32];
    hash.copy_from_slice(&raw[1..]);
    (set, BytesN::from_array(e, &hash))
}

/// Calls the native ML-DSA verification for `set`. Traps if the signature is
/// invalid, or with [`VerifierError::SigDataLength`] if the key or signature
/// length does not match `set`.
///
/// This is the only place the contract reaches the host primitive; the
/// known-answer tests drive it directly with NIST vectors.
fn verify_native(
    e: &Env,
    set: ParameterSet,
    public_key: &Bytes,
    message: &Bytes,
    signature: &Bytes,
    context: &Bytes,
) {
    let crypto = e.crypto();
    match set {
        ParameterSet::MlDsa44 => crypto.ml_dsa_44_verify(
            &fixed::<1312>(e, public_key),
            message,
            &fixed::<2420>(e, signature),
            context,
        ),
        ParameterSet::MlDsa65 => crypto.ml_dsa_65_verify(
            &fixed::<1952>(e, public_key),
            message,
            &fixed::<3309>(e, signature),
            context,
        ),
        ParameterSet::MlDsa87 => crypto.ml_dsa_87_verify(
            &fixed::<2592>(e, public_key),
            message,
            &fixed::<4627>(e, signature),
            context,
        ),
    }
}

/// Converts `bytes` to a fixed-length value, trapping with
/// [`VerifierError::SigDataLength`] on a length mismatch.
fn fixed<const N: usize>(e: &Env, bytes: &Bytes) -> BytesN<N> {
    BytesN::try_from(bytes).unwrap_or_else(|_| panic_with_error!(e, VerifierError::SigDataLength))
}

#[cfg(test)]
mod kat;
