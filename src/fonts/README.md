# Fonts

Geist and Geist Mono, variable weight 100 to 900, loaded with `next/font/local` in
`src/app/layout.tsx`. They live here so that a build needs no font service.

- **Source:** the npm package [`geist`](https://www.npmjs.com/package/geist) 1.10.0, published
  by Vercel from [`vercel/geist-font`](https://github.com/vercel/geist-font): the files
  `dist/fonts/geist-sans/Geist-Variable.woff2` and
  `dist/fonts/geist-mono/GeistMono-Variable.woff2`, unchanged.
- **Licence:** SIL Open Font License 1.1, in [`OFL.txt`](./OFL.txt) (the package's
  `LICENSE.txt`). Keep it beside the files.

To update, replace the files from a newer release and change the version above. A Biome rule
refuses `next/font/google`.
