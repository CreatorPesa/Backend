import { readFileSync } from 'fs';
import path from 'path';
import { envSchema } from '@/config/env';

// .env.example is the setup reference for new contributors; it has to list
// every variable src/config/env.ts reads (commented-out entries count).
describe('.env.example', () => {
  const example = readFileSync(path.join(__dirname, '../../.env.example'), 'utf8');

  it.each(Object.keys(envSchema.shape))('documents %s', (key) => {
    expect(example).toMatch(new RegExp(`^(# )?${key}=`, 'm'));
  });
});
