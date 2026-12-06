import {describe, expect, it} from 'vitest';
import {extractPhoneNumbers, toDialableNumber, toStoredNumber} from '@lib/crm/phoneNumbers';

describe('CRM phone numbers', () => {
  it('normalises the shapes Iranian mobiles arrive in', () => {
    for(const raw of ['09121234567', '9121234567', '+989121234567', '989121234567', '00989121234567', '0912 123 4567', '۰۹۱۲-۱۲۳-۴۵۶۷']) {
      expect(toStoredNumber(raw), raw).toBe('00989121234567');
      expect(toDialableNumber(raw), raw).toBe('09121234567');
    }
  });

  it('keeps foreign numbers international', () => {
    expect(toDialableNumber('+44 20 7946 0958')).toBe('00442079460958');
  });

  it('refuses extensions, card numbers and placeholders', () => {
    for(const raw of ['553', '6037991234567893', 'tg_123456789', '', 'hello']) {
      expect(toDialableNumber(raw), raw).toBeUndefined();
    }
  });

  it('finds numbers inside a message, once each', () => {
    const found = extractPhoneNumbers('شماره من ۰۹۱۲ ۱۲۳ ۴۵۶۷ هست، یا 09121234567، کارت 6037991234567893 و دفتر +98 21 8888 7777');
    expect(found.map((c) => c.dialable)).toEqual(['09121234567', '02188887777']);
    expect(found[0].raw).toBe('۰۹۱۲ ۱۲۳ ۴۵۶۷');
  });
});
