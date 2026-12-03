# Suno to MP3 API

A small Node.js API hosted on Render. It accepts a Suno song URL, requests the source audio through MasterAudio, converts decodable audio to MP3 using FFmpeg, and returns the MP3 bytes directly.

## Endpoint

```http
GET /api/mp3?url=https%3A%2F%2Fsuno.com%2Fsong%2FYOUR_SONG_ID
```

Successful response:

- `200 OK`
- `Content-Type: audio/mpeg`
- `Content-Disposition: attachment; filename="song-title.mp3"`
- Response body: MP3 audio bytes

Example:

```bash
curl -L --get \
  --data-urlencode 'url=https://suno.com/song/YOUR_SONG_ID' \
  'https://YOUR-RENDER-SERVICE.onrender.com/api/mp3' \
  --output song.mp3
```

`GET /` returns API usage information. `GET /health` is a health check.

## Notes

- Use only songs you own or are authorized to download.
- This service does not bypass access controls or decrypt encrypted audio. If the upstream API marks a source as encrypted or FFmpeg cannot decode it, the API returns a JSON error instead of a fake MP3.
- Maximum source and output size: 100 MB.
- MP3 conversion uses the bundled `ffmpeg-static` binary.
