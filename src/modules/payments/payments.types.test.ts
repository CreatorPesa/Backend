import { initiateTipSchema, initiateWithdrawalSchema } from '@/modules/payments/payments.types';

const channelId = '6f1c2d4e-8a3b-4c5d-9e7f-0a1b2c3d4e5f';

describe('payment request schemas', () => {
  describe('anchorDomain', () => {
    it('defaults to DEFAULT_ANCHOR_DOMAIN', () => {
      const parsed = initiateTipSchema.parse({ channelId, amount: '5' });
      expect(parsed.anchorDomain).toBe('anchor.invalid');
    });

    it('accepts the configured anchor, case-insensitively', () => {
      const parsed = initiateTipSchema.parse({
        channelId,
        amount: '5',
        anchorDomain: ' Anchor.INVALID ',
      });
      expect(parsed.anchorDomain).toBe('anchor.invalid');
    });

    it.each([
      'evil.example.com',
      '169.254.169.254',
      'localhost:6379',
      'anchor.invalid.evil.example.com',
    ])('rejects an anchor domain that is not configured: %s', (anchorDomain) => {
      expect(() => initiateTipSchema.parse({ channelId, amount: '5', anchorDomain })).toThrow(
        /Unsupported anchor domain/,
      );
      expect(() =>
        initiateWithdrawalSchema.parse({ channelId, amount: '5', anchorDomain }),
      ).toThrow(/Unsupported anchor domain/);
    });
  });

  describe('amount', () => {
    it.each(['0.1', '1', '49999.9999999', '50000'])('accepts %s', (amount) => {
      expect(initiateTipSchema.parse({ channelId, amount }).amount).toBe(amount);
    });

    it.each(['0.09', '50000.0000001', '-1', '1e3', '1.12345678', 'abc', ''])(
      'rejects %s',
      (amount) => {
        expect(() => initiateTipSchema.parse({ channelId, amount })).toThrow();
      },
    );
  });

  describe('broadcast text', () => {
    it('strips control and format characters from text shown on the live overlay', () => {
      const parsed = initiateTipSchema.parse({
        channelId,
        amount: '1',
        fanDisplayName: 'Ama\u0000‮ ',
        message: ' hi​ there\u0007 ',
      });
      expect(parsed.fanDisplayName).toBe('Ama');
      expect(parsed.message).toBe('hi there');
    });
  });
});
