//! Generates a fresh ML-DSA-65 key and prints, as shell assignments, the hex
//! arguments for a testnet smoke check of the verifier: a 32-byte digest,
//! the key data, valid signature data and corrupted signature data.
//!
//! Only public values are printed; the secret key never leaves this process.
//!
//! Usage: `cargo run -q --example smoke_sign -p bellwether-verifier`

use bellwether_verifier::{ParameterSet, CONTEXT};
use fips204::ml_dsa_65;
use fips204::traits::{SerDes, Signer};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

fn main() {
    let (public_key, secret_key) = ml_dsa_65::try_keygen().expect("keygen");
    let public_key = public_key.into_bytes();

    // Stands in for the smart account's auth digest.
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let digest = Sha256::digest(format!("bellwether smoke check {nanos}"));

    let signature = secret_key.try_sign(&digest, CONTEXT).expect("sign");

    let mut key_data = vec![ParameterSet::MlDsa65.tag()];
    key_data.extend_from_slice(&Sha256::digest(public_key));

    let mut sig_data = public_key.to_vec();
    sig_data.extend_from_slice(&signature);

    // Flip one bit inside the signature (not the public key), so the failure
    // comes from ML-DSA verification rather than the key-hash check.
    let mut corrupted = sig_data.clone();
    corrupted[public_key.len() + 100] ^= 0x01;

    println!("DIGEST={}", hex::encode(digest));
    println!("KEY_DATA={}", hex::encode(key_data));
    println!("SIG_DATA={}", hex::encode(sig_data));
    println!("BAD_SIG_DATA={}", hex::encode(corrupted));
}
