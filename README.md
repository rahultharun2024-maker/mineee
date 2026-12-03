# Suno Audio Downloader

A small local web utility that:
- accepts a Suno song URL,
- calls MasterAudio's `/api/suno` endpoint with `download=true`,
- displays song metadata and artwork,
- proxies the returned CloudFront audio URL to a browser download.

## Requirements
- Node.js 18 or newer
- Internet access

## Run
```bash
npm start
```
Then open http://localhost:3000

No npm dependencies are required.

## Notes
- The Node server acts as a same-origin proxy, avoiding browser CORS restrictions for the MasterAudio API and audio download.
- MasterAudio may change its API, block automated requests, or require additional headers.
- If `encrypted: true` is returned, this utility downloads the exact audio file provided by the API. It does not decrypt it. The JSON fields alone do not establish the encryption algorithm or a permitted decryption procedure.
- The download proxy only accepts HTTPS URLs on `*.cloudfront.net` to limit server-side request forgery risk.
- Use only for songs you own or are authorized to download.

## Deploy free on Render

1. Create a **public** GitHub repository and upload the contents of this folder (so `server.js`, `package.json`, `render.yaml`, and `public/` are at the repository root).
2. In Render, choose **New → Blueprint** and connect that repository.
3. Render reads `render.yaml`; review the service and choose **Apply**.
4. When the deploy finishes, open the `onrender.com` URL shown in the Render dashboard.

The free instance may spin down after inactivity and take a little time to wake up. Availability and free-tier terms are controlled by Render and can change.
