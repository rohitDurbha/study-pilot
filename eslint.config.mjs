import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'backend/**', 'public/**', 'next-env.d.ts'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // Backend payloads are typed in app/lib/api-types.ts, so an untyped
      // value fails the lint step instead of slipping through.
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
];

export default config;
