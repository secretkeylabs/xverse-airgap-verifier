import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  plugins: [
    viteSingleFile(),
    {
      name: 'build-csp',
      apply: 'build',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html.replace(
            '<meta charset="UTF-8">',
            `$&\n    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; font-src 'none'; img-src data: blob:; media-src blob:; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">`,
          );
        },
      },
    },
  ],
  build: {
    target: 'es2022',
    modulePreload: false,
  },
});
