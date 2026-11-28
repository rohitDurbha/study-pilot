import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'backend/**', 'public/**', 'next-env.d.ts'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // The imported dashboard and API helpers still pass many untyped
      // payloads around. Typing them is tracked in ROADMAP.md, so these warn
      // for now instead of failing the build.
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
];

export default config;
