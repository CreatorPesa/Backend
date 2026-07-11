import { KMSClient, DecryptCommand } from '@aws-sdk/client-kms';
import { Keypair } from '@stellar/stellar-sdk';
import { env } from '@/config/env';
import { UpstreamServiceError } from '@/lib/errors';
import { logger } from '@/lib/logger';

// Provides the platform's operational Stellar keypair (see
// registry.service.ts / escrow.service.ts / sep10.client.ts). Two
// implementations, selected by SIGNING_KEY_PROVIDER:
//
//  - env: reads the raw secret from an environment variable. Local/test
//    only — a secret sitting in plaintext config is exactly what this
//    exists to avoid in any shared environment.
//
//  - kms-envelope: the secret is stored ENCRYPTED (STELLAR_VERIFIER_SECRET_ENCRYPTED,
//    a base64 KMS ciphertext blob) and decrypted via AWS KMS at process
//    start, then held in memory for the process lifetime. This is envelope
//    encryption, not remote signing — AWS KMS's supported key specs are
//    RSA, ECC_NIST_P256/P384/P521, and ECC_SECG_P256K1; it has no Ed25519
//    support, and Stellar signs with Ed25519. So KMS protects the secret
//    at rest and the actual transaction signing still happens locally via
//    stellar-sdk, in this process, same as the env provider. A system that
//    needs the private key to never exist in this process's memory at all
//    would need a signer that natively supports Ed25519 remote signing —
//    HashiCorp Vault's Transit secrets engine is the common choice for
//    that — which is a real alternative worth evaluating, not implemented
//    here.
export interface SigningKeyProvider {
  getVerifierKeypair(): Promise<Keypair>;
}

// Secret/ciphertext are constructor parameters defaulting to the env
// singleton, rather than read from `env` directly inside the method — this
// is what makes both providers unit-testable without mutating process.env,
// which has no effect once config/env.ts has already parsed it once at
// import time.
export class EnvSigningKeyProvider implements SigningKeyProvider {
  constructor(private readonly secret: string | undefined = env.STELLAR_VERIFIER_SECRET) {}

  async getVerifierKeypair(): Promise<Keypair> {
    if (!this.secret) {
      throw new UpstreamServiceError('STELLAR_VERIFIER_SECRET is not configured');
    }
    return Keypair.fromSecret(this.secret);
  }
}

export class KmsEnvelopeSigningKeyProvider implements SigningKeyProvider {
  private cached: Keypair | undefined;
  private inFlight: Promise<Keypair> | undefined;

  constructor(
    private readonly kms: KMSClient = new KMSClient({ region: env.AWS_REGION }),
    private readonly ciphertextBase64: string | undefined = env.STELLAR_VERIFIER_SECRET_ENCRYPTED,
  ) {}

  async getVerifierKeypair(): Promise<Keypair> {
    if (this.cached) return this.cached;
    // Multiple concurrent callers before the first decrypt resolves should
    // share one in-flight KMS call rather than each firing their own.
    if (!this.inFlight) this.inFlight = this.decrypt();
    return this.inFlight;
  }

  private async decrypt(): Promise<Keypair> {
    if (!this.ciphertextBase64) {
      throw new UpstreamServiceError('STELLAR_VERIFIER_SECRET_ENCRYPTED is not configured');
    }

    try {
      const result = await this.kms.send(
        new DecryptCommand({ CiphertextBlob: Buffer.from(this.ciphertextBase64, 'base64') }),
      );
      if (!result.Plaintext) {
        throw new UpstreamServiceError('KMS returned no plaintext for the verifier secret');
      }

      const secret = Buffer.from(result.Plaintext).toString('utf8');
      this.cached = Keypair.fromSecret(secret);
      logger.info('verifier keypair decrypted via KMS envelope and cached for process lifetime');
      return this.cached;
    } catch (err) {
      this.inFlight = undefined; // allow retry on next call rather than caching a failure
      logger.error({ err }, 'failed to decrypt verifier secret via KMS');
      throw new UpstreamServiceError('Failed to decrypt verifier secret via KMS');
    }
  }
}

let provider: SigningKeyProvider | undefined;

export function getSigningKeyProvider(): SigningKeyProvider {
  if (!provider) {
    provider =
      env.SIGNING_KEY_PROVIDER === 'kms-envelope'
        ? new KmsEnvelopeSigningKeyProvider()
        : new EnvSigningKeyProvider();
  }
  return provider;
}
