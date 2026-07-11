import { Keypair } from '@stellar/stellar-sdk';
import { EnvSigningKeyProvider, KmsEnvelopeSigningKeyProvider } from '@/lib/signing-key-provider';
import { UpstreamServiceError } from '@/lib/errors';
import type { KMSClient } from '@aws-sdk/client-kms';

describe('EnvSigningKeyProvider', () => {
  it('returns the keypair for the configured secret', async () => {
    const keypair = Keypair.random();
    const provider = new EnvSigningKeyProvider(keypair.secret());

    const result = await provider.getVerifierKeypair();

    expect(result.publicKey()).toBe(keypair.publicKey());
  });

  it('throws when no secret is configured', async () => {
    const provider = new EnvSigningKeyProvider(undefined);
    await expect(provider.getVerifierKeypair()).rejects.toThrow(UpstreamServiceError);
  });
});

describe('KmsEnvelopeSigningKeyProvider', () => {
  function mockKmsClient(plaintext: Buffer | undefined): { send: jest.Mock } {
    return { send: jest.fn().mockResolvedValue({ Plaintext: plaintext }) };
  }

  const fakeCiphertext = Buffer.from('fake-ciphertext').toString('base64');

  it('decrypts the ciphertext via KMS and returns the keypair', async () => {
    const keypair = Keypair.random();
    const kms = mockKmsClient(Buffer.from(keypair.secret(), 'utf8'));

    const provider = new KmsEnvelopeSigningKeyProvider(kms as unknown as KMSClient, fakeCiphertext);
    const result = await provider.getVerifierKeypair();

    expect(result.publicKey()).toBe(keypair.publicKey());
    expect(kms.send).toHaveBeenCalledTimes(1);
  });

  it('caches the decrypted keypair — only calls KMS once across repeated calls', async () => {
    const keypair = Keypair.random();
    const kms = mockKmsClient(Buffer.from(keypair.secret(), 'utf8'));

    const provider = new KmsEnvelopeSigningKeyProvider(kms as unknown as KMSClient, fakeCiphertext);
    await provider.getVerifierKeypair();
    await provider.getVerifierKeypair();
    await provider.getVerifierKeypair();

    expect(kms.send).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight decrypt across concurrent callers', async () => {
    const keypair = Keypair.random();
    const kms = mockKmsClient(Buffer.from(keypair.secret(), 'utf8'));

    const provider = new KmsEnvelopeSigningKeyProvider(kms as unknown as KMSClient, fakeCiphertext);
    const [a, b] = await Promise.all([
      provider.getVerifierKeypair(),
      provider.getVerifierKeypair(),
    ]);

    expect(a.publicKey()).toBe(b.publicKey());
    expect(kms.send).toHaveBeenCalledTimes(1);
  });

  it('throws when KMS returns no plaintext', async () => {
    const kms = mockKmsClient(undefined);

    const provider = new KmsEnvelopeSigningKeyProvider(kms as unknown as KMSClient, fakeCiphertext);
    await expect(provider.getVerifierKeypair()).rejects.toThrow(UpstreamServiceError);
  });

  it('throws when no ciphertext is configured', async () => {
    const kms = mockKmsClient(Buffer.from('unused'));

    const provider = new KmsEnvelopeSigningKeyProvider(kms as unknown as KMSClient, undefined);
    await expect(provider.getVerifierKeypair()).rejects.toThrow(UpstreamServiceError);
  });
});
