---
sync: none
reason: bundled font files with recorded versions, without a commit on a branch
---
# Geist and Geist Mono

The original variable WOFF2 files and licence come from Wayfinder's bundled
copy of [Vercel Geist](https://github.com/vercel/geist-font). Versions below
are from the files' name tables. Both use the SIL Open Font License 1.1 in
[LICENSE.txt](LICENSE.txt). The fonts credit the Geist Project Authors (2024)
and the supplied licence credits the same authors (2026).

| Original | Version | SHA-256 |
|---|---|---|
| Geist-Variable.woff2 | 1.800 | 2ffebe993e969069a9789d15164b7715d42491b5835516c5e3b935d5f81b05f1 |
| GeistMono-Variable.woff2 | 1.700 | afaacc4c5fbba89d2ebf7a02dc4070208540874592a5504d57175782fe893101 |

Run `python3 scripts/split-inter.py` with fontTools and Brotli. Copy the printed
ranges to the corresponding faces in `ui/src/index.css` and
`ui/src/present/present.css`. The presentation uses the sans faces only.
`scripts/split-inter.py` writes the subsets in `ui/src/assets/fonts/`.
