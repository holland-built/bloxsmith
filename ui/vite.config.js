import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { pageAbout } from './src/lib/pageAbout.js'
import { missingClasses, trimAstryx, usedClasses } from './trimAstryx.js'

// Dev: proxy API to the running Go server (:8090 launchd dev copy)
export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'page-introductions',
    // Keep the full guide behind DocsPanel's lazy import. A page needs only its
    // three opening lines, still taken from the same source: ?about is the line
    // that is always in view, ?about-more all three, fetched on the first press.
    load(id) {
      const [, file, more] = id.match(/^(.*\/docs\/TABS\.md)\?about(-more)?$/) ?? []
      if (!file) return null
      this.addWatchFile(file)
      const pages = readFileSync(file, 'utf8').split('\n## ').slice(1).map(section => {
        const [heading, ...body] = section.split('\n')
        return [heading, body.join('\n').trimStart().split('\n').slice(0, 3).join('\n')]
      })
      const markdown = pages.map(([heading, lines]) => `\n## ${heading}\n${lines}`).join('\n')
      if (more) return `export default ${JSON.stringify(markdown)}`
      return `export default ${JSON.stringify(Object.fromEntries(pages.flatMap(([heading]) => {
        const about = pageAbout(markdown, heading)
        return about ? [[heading, [about[0].text, about[2].text.startsWith('Changes your Infoblox.') ? 1 : 0]]] : []
      })))}`
    },
  }, {
    name: 'present-page-alone',
    // Vite adds its preload helper to every page. Shared by two pages it would
    // move out of the app's entry into a file every app chunk then imports, and
    // it calls fetch. The presentation loads nothing lazily, so it goes without.
    enforce: 'post',
    transform(code, id) {
      if (!id.endsWith('/present.html')) return null
      return { code: code.replace(/import\s*["'][^"']*modulepreload-polyfill[^"']*["'];?/, ''), map: null }
    },
  }, {
    name: 'trim-astryx',
    // After Tailwind has put every import of index.css in one file, before Vite
    // names that file by what is in it.
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (!id.endsWith('/src/index.css')) return null
      return { code: trimAstryx(code, usedClasses()), map: null }
    },
    // The check on that: a class the built app can put on the page whose rule was
    // left out stops the build, so a part never ships without its styles.
    generateBundle(_, bundle) {
      const missing = missingClasses(Object.values(bundle).map((file) => file.code ?? ''))
      if (missing.length) this.error(`trim-astryx left out styles the app uses: ${missing.slice(0, 5).join(', ')} (${missing.length} in all)`)
    },
  }],
  server: {
    port: 8095,
    proxy: {
      '/api': 'http://localhost:8090',
    },
  },
  build: {
    modulePreload: {
      // Each lazy part lists the files to fetch with it. The scripts index.html
      // has already loaded are left out of those lists, which only cost bytes.
      // Styles stay, and a script left out is still loaded by its own import.
      resolveDependencies: (_, deps, { hostType }) => (hostType === 'html' ? deps
        : deps.filter((file) => !/(^|\/)(index|rolldown-runtime|vendor-react|vendor-astryx|preload-helper)-[^/]+\.js$/.test(file))),
    },
    rollupOptions: {
      // Two pages. present.html is the customer presentation: made-up data
      // only, sharing nothing with the app but React and the font file.
      input: { index: 'index.html', present: 'present.html' },
      output: {
        // Named vendor chunks, on top of the per-tab chunks that
        // `lazy(() => import(...))` in src/App.jsx already produces.
        //
        // THIS IS `codeSplitting`, NOT `manualChunks`, AND THAT IS NOT A STYLE
        // CHOICE. Vite 8 bundles with Rolldown, not Rollup, and Rolldown has
        // three spellings of this option with two of them deprecated:
        //   manualChunks    Rollup-compat shim. Function form only (no object
        //                   form), and silently IGNORED when either of the
        //                   others is set. Deprecated.
        //   advancedChunks  deprecated in this version too — it builds clean
        //                   but prints "advancedChunks option is deprecated"
        //                   on every single build.
        //   codeSplitting   the current one, and the only one that is silent.
        // Since the entire point of this change was to stop a build printing a
        // warning, shipping a different warning would be a strange trade.
        //
        // ORDER IS LOAD-BEARING, AND IT IS THE OPPOSITE OF WHAT IT LOOKS LIKE.
        // A group does not claim only the modules its `test` matches — it also
        // pulls in their dependencies. recharts depends on react, so with
        // `charts` listed first the charts chunk swallowed react and react-dom
        // whole. The entry chunk then had to import `charts` statically just to
        // get React, Vite emitted a <link rel="modulepreload"> for it, and all
        // 403 kB of recharts was downloaded on every route including the ones
        // with no chart on them — measured at 726 KB on #provision, i.e. the
        // split bought nothing. Listing `vendor-react` first lets it claim react
        // before charts can, and #provision drops to 331 KB.
        //
        // The reason for the original order does not actually exist: the worry
        // was that the react pattern would catch react-redux (recharts 3's
        // store), but both alternations require a path separator immediately
        // after the package name, so `react-redux/` cannot match `react/`.
        codeSplitting: {
          groups: [
            {
              // React itself. Separated from the app code so a UI change does
              // not invalidate the framework's cache entry too. Downloaded on
              // every route, which is correct — every route needs it.
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              // Keep theme code cached without pulling lazy controls into the
              // shell's initial download. Controls get their own async chunks.
              name: 'vendor-astryx',
              test: /[\\/]node_modules[\\/](?:@astryxdesign[\\/](?:core[\\/]dist[\\/]theme[\\/]|theme-neutral)|@stylexjs)[\\/]/,
            },
            {
              // recharts and everything it drags in. 7 of the 15 tabs import
              // it, so Rolldown would hoist it into a shared chunk anyway —
              // naming it is what makes the number legible in the build table
              // and what keeps it cacheable across releases, since tab code
              // changes most weeks and recharts does not.
              //
              // victory-vendor is recharts' d3 re-export shim; redux,
              // react-redux, immer and reselect are recharts 3's internal
              // store; es-toolkit and clsx are its utility deps. None of them
              // are app dependencies and none appear in ui/package.json — the
              // app's only chart import is `recharts` itself, in 7 tab files.
              name: 'charts',
              test: /[\\/]node_modules[\\/](recharts|victory-vendor|d3-[^\\/]+|internmap|delaunator|robust-predicates|redux|react-redux|immer|reselect|use-sync-external-store|es-toolkit|clsx)[\\/]/,
            },
          ],
        },
      },
    },
  },
})
