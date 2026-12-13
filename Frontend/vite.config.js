import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The build drops `blocking="render"` from the app's script tag (see chat.html): put it back
const keepRenderBlocking = {
  name: 'keep-render-blocking',
  transformIndexHtml: {
    order: 'post',
    handler: (html, { filename }) =>
      filename.endsWith('chat.html')
        ? html.replace('<script type="module" crossorigin', '<script type="module" blocking="render" crossorigin')
        : html,
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), keepRenderBlocking],
  build: {
    // Hashed app files, apart from the website files in public/assets
    assetsDir: "app",
    rolldownOptions: {
      // The website is served at "/", the chat app at "/chat"
      input: ["index.html", "chat.html"],
      output: {
        // Long-lived vendor code in its own cacheable chunks
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
})
